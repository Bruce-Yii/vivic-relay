/**
 * Jira REST access, kept behind a tiny interface so the rest of the app never
 * touches @forge/api directly and so the tests can drive it with a fake fetch.
 */

const FIELDS = [
  'summary',
  'description',
  'issuetype',
  'status',
  'priority',
  'assignee',
  'reporter',
  'labels',
  'components',
  'duedate',
  'timetracking',
  'created',
  'updated',
  'project',
  'parent',
  'issuelinks',
].join(',');

/**
 * The search adds `comment` to the single-issue field list.
 *
 * The audit used to score every issue with `comments: []`, so an issue with twelve comments
 * was reported as "Urgent but undiscussed" and scored four points lower than the same
 * issue in the panel. Asking for the field in the search request costs one extra field in
 * a response we are already fetching, rather than one request per issue.
 */
const SEARCH_FIELDS = [...FIELDS.split(','), 'comment'].join(',');

/**
 * Jira Cloud caps the enhanced search at 100 issues per page, and in practice returns at
 * most 50 without a nextPageToken. We never page: this app audits at most 50 issues.
 */
const SEARCH_PAGE_SIZE = 50;
const COMMENT_LIMIT = 20;

export class JiraError extends Error {
  constructor(message, status, detail) {
    super(message);
    this.name = 'JiraError';
    this.status = status;
    this.detail = detail;
  }
}

async function readBody(response) {
  const text = typeof response.text === 'function' ? await response.text() : '';
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function assertOk(response, what) {
  if (response.ok) return;
  throw new JiraError(
    `Jira rejected ${what} (HTTP ${response.status})`,
    response.status,
    null,
  );
}

/**
 * @param {{
 *   requestJira: (route: any, init?: any) => Promise<any>,
 *   route: (strings: TemplateStringsArray, ...values: any[]) => any,
 * }} deps injected from @forge/api at the call site
 */
export function createJiraClient(deps) {
  const { requestJira, route } = deps;

  async function getIssueRaw(issueKey) {
    const response = await requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=${FIELDS}&expand=renderedFields`,
      { headers: { Accept: 'application/json' } },
    );
    if (response.status === 404) {
      throw new JiraError(`Issue ${issueKey} was not found, or you cannot see it.`, 404, null);
    }
    assertOk(response, `issue ${issueKey}`);
    return response.json();
  }

  async function getComments(issueKey, limit = COMMENT_LIMIT) {
    const response = await requestJira(
      route`/rest/api/3/issue/${issueKey}/comment?maxResults=${limit}&orderBy=created`,
      { headers: { Accept: 'application/json' } },
    );
    if (!response.ok) return [];
    const body = await response.json();
    return Array.isArray(body?.comments) ? body.comments : [];
  }

  /** Fetch one issue plus its comments in the shape normalizeIssue expects. */
  async function getIssue(issueKey) {
    const [raw, comments] = await Promise.all([getIssueRaw(issueKey), getComments(issueKey)]);
    return { raw, comments };
  }

  /**
   * Open issues in a project, most recently updated first.
   *
   * Jira Cloud removed the legacy `/rest/api/3/search` endpoint entirely (it answers
   * HTTP 410, see Atlassian CHANGE-2046), and the enhanced `/rest/api/3/search/jql`
   * endpoint replaced it with nextPageToken paging. There is therefore no legacy
   * fallback worth writing: if the enhanced endpoint is unavailable we surface the
   * error rather than retrying against a removed API and reporting a confusing 410.
   */
  async function searchOpenIssues(projectKey, limit = 25) {
    const max = Math.max(1, Math.min(50, limit));
    const jql = `project = "${projectKey}" AND statusCategory != Done ORDER BY updated DESC`;

    const response = await requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jql,
        maxResults: Math.min(max, SEARCH_PAGE_SIZE),
        // The enhanced endpoint returns only the fields you name.
        fields: SEARCH_FIELDS.split(','),
      }),
    });

    if (response.status === 410 || response.status === 404) {
      throw new JiraError(
        `This Jira site rejected the enhanced search endpoint (HTTP ${response.status}). ` +
          'Project audits need /rest/api/3/search/jql.',
        response.status,
        null,
      );
    }
    assertOk(response, `project search for ${projectKey}`);

    const body = await response.json();
    if (!Array.isArray(body?.issues)) return [];

    // Jira returns the comment field as `{ comments: [...], total, maxResults }` on a
    // search, and the audit needs the same array `getComments` returns for a single issue.
    return body.issues.slice(0, max).map((issue) => {
      const comments = issue?.fields?.comment?.comments;
      return {
        ...issue,
        fields: { ...issue.fields, comment: undefined },
        comments: Array.isArray(comments) ? comments.slice(0, COMMENT_LIMIT) : [],
      };
    });
  }

  // Advisory only. The asUser POST still enforces current Jira permissions.
  async function commentPermission(issueKey) {
    try {
      const response = await requestJira(
        route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=ADD_COMMENTS`,
        { headers: { Accept: 'application/json' } });
      if (!response.ok) return null;
      const allowed = (await response.json())?.permissions?.ADD_COMMENTS?.havePermission;
      return typeof allowed === 'boolean' ? allowed : null;
    } catch {
      return null;
    }
  }

  /** Post an ADF comment. Returns the created comment id. */
  async function addComment(issueKey, adfDocument) {
    const response = await requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: adfDocument }),
    });
    assertOk(response, `comment on ${issueKey}`);
    const body = await response.json();
    return body?.id ?? null;
  }

  async function latestComment(issueKey) {
    const response=await requestJira(
      route`/rest/api/3/issue/${issueKey}/comment?maxResults=1&orderBy=-created`,
      {headers:{Accept:'application/json'}});
    assertOk(response,'latest comment');
    const body=await response.json();
    if(!Array.isArray(body?.comments)) throw new Error('Invalid comment response');
    return body.comments[0] ?? null;
  }

  return { getIssue, getIssueRaw, getComments, searchOpenIssues, commentPermission, addComment, latestComment };
}

/** The fields list, exported so tests can assert request shapes. */
export const REQUESTED_FIELDS = FIELDS;
