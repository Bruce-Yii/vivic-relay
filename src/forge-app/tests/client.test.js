/**
 * Tests for the Jira REST client — the one module that talks to the outside world.
 *
 * A fake `requestJira`/`route` pair drives it, so these tests pin down the exact request
 * shapes Jira receives: the fields list, the enhanced-search body, the comment payload,
 * and the error mapping. Getting these wrong is the difference between "works on my
 * tenant" and "judge sees an error box".
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createJiraClient, JiraError, REQUESTED_FIELDS } from '../src/jira/client.js';

/** Minimal `route` tagged-template stand-in: joins the parts and values. */
function route(strings, ...values) {
  return strings.reduce((acc, part, i) => acc + part + (i < values.length ? values[i] : ''), '');
}

/** Build a response stub with the fields the client reads. */
function response({ status = 200, body = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function recordingClient(handler) {
  const calls = [];
  const client = createJiraClient({
    route,
    requestJira: async (url, init) => {
      calls.push({ url, init });
      return handler(url, init, calls.length);
    },
  });
  return { client, calls };
}

// ---------------------------------------------------------------- issue fetch

test('getIssue requests the documented fields and the comment collection', async () => {
  const { client, calls } = recordingClient((url) => {
    if (url.includes('/comment')) {
      return response({ body: { comments: [{ id: '1', body: { type: 'doc', content: [] } }] } });
    }
    return response({ body: { id: '1', key: 'PROJ-1', fields: { summary: 'x' } } });
  });

  const result = await client.getIssue('PROJ-1');
  assert.equal(result.raw.key, 'PROJ-1');
  assert.equal(result.comments.length, 1);

  const issueCall = calls.find((c) => c.url.includes('/issue/PROJ-1?'));
  assert.ok(issueCall, 'expected an issue fetch');
  assert.ok(issueCall.url.startsWith('/rest/api/3/issue/PROJ-1'));
  // Every field the engine reads must be requested, or it silently sees undefined.
  for (const field of ['summary', 'description', 'status', 'assignee', 'issuelinks', 'timetracking']) {
    assert.ok(
      issueCall.url.includes(field),
      `the request omits ${field}, so the engine would read undefined`,
    );
  }
});

test('REQUESTED_FIELDS covers everything normalizeIssue reads', () => {
  const fields = REQUESTED_FIELDS.split(',');
  for (const required of [
    'summary',
    'description',
    'issuetype',
    'status',
    'priority',
    'assignee',
    'labels',
    'components',
    'duedate',
    'timetracking',
    'updated',
    'project',
    'issuelinks',
  ]) {
    assert.ok(fields.includes(required), `missing field ${required}`);
  }
});

test('a 404 on the issue becomes a friendly JiraError', async () => {
  const { client } = recordingClient(() => response({ status: 404 }));
  await assert.rejects(
    () => client.getIssue('PROJ-404'),
    (error) => {
      assert.ok(error instanceof JiraError);
      assert.equal(error.status, 404);
      assert.match(error.message, /was not found, or you cannot see it/);
      return true;
    },
  );
});

test('a failing comment fetch degrades to no comments instead of failing the card', async () => {
  const { client } = recordingClient((url) => {
    if (url.includes('/comment')) return response({ status: 403, body: {} });
    return response({ body: { id: '1', key: 'PROJ-1', fields: { summary: 'x' } } });
  });
  const result = await client.getIssue('PROJ-1');
  assert.deepEqual(result.comments, []);
  assert.equal(result.raw.key, 'PROJ-1');
});

// -------------------------------------------------------------------- search

test('searchOpenIssues uses the enhanced endpoint with a POST body Jira accepts', async () => {
  const { client, calls } = recordingClient(() =>
    response({ body: { issues: [{ id: '1', key: 'PROJ-1', fields: {} }] } }),
  );

  const issues = await client.searchOpenIssues('PROJ', 10);
  assert.equal(issues.length, 1);
  assert.equal(calls.length, 1, 'only the enhanced endpoint should be called');

  const call = calls[0];
  assert.equal(call.url, '/rest/api/3/search/jql');
  assert.equal(call.init.method, 'POST');

  const body = JSON.parse(call.init.body);
  assert.match(body.jql, /project = "PROJ"/);
  assert.match(body.jql, /statusCategory != Done/);
  assert.equal(body.maxResults, 10);
  // The enhanced endpoint returns only named fields, so this must be a real array.
  assert.ok(Array.isArray(body.fields));
  assert.ok(body.fields.includes('summary'));
});

test('searchOpenIssues clamps the page size to Jira limits', async () => {
  const { client, calls } = recordingClient(() => response({ body: { issues: [] } }));
  await client.searchOpenIssues('PROJ', 500);
  assert.ok(JSON.parse(calls[0].init.body).maxResults <= 50);

  await client.searchOpenIssues('PROJ', 0);
  assert.ok(JSON.parse(calls[1].init.body).maxResults >= 1);
});

test('a removed search endpoint surfaces a clear error, not a silent empty result', async () => {
  const { client } = recordingClient(() => response({ status: 410, body: {} }));
  await assert.rejects(
    () => client.searchOpenIssues('PROJ', 10),
    (error) => {
      assert.ok(error instanceof JiraError);
      assert.equal(error.status, 410);
      assert.match(error.message, /search\/jql/);
      return true;
    },
  );
});

test('search tolerates a response without an issues array', async () => {
  const { client } = recordingClient(() => response({ body: {} }));
  assert.deepEqual(await client.searchOpenIssues('PROJ', 10), []);
});

// ------------------------------------------------------------------- comment

test('addComment posts an ADF body and returns the new id', async () => {
  const { client, calls } = recordingClient(() => response({ body: { id: '20001' } }));
  const doc = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [] }] };

  const id = await client.addComment('PROJ-1', doc);
  assert.equal(id, '20001');
  assert.equal(calls[0].url, '/rest/api/3/issue/PROJ-1/comment');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { body: doc });
});

test('addComment failure throws rather than pretending it posted', async () => {
  const { client } = recordingClient(() => response({ status: 403, body: {} }));
  await assert.rejects(
    () => client.addComment('PROJ-1', { type: 'doc', version: 1, content: [] }),
    JiraError,
  );
});
test('issue comment preflight distinguishes explicit denial from unavailable evidence', async () => {
  for (const flag of [true,false,undefined,'false']) {
    const {client,calls} = recordingClient(() => response({body:{
      permissions:{ADD_COMMENTS:{havePermission:flag}}
    }}));
    assert.equal(await client.commentPermission('APP-8'), typeof flag==='boolean'?flag:null);
    assert.equal(calls[0].url, '/rest/api/3/mypermissions?issueKey=APP-8&permissions=ADD_COMMENTS');
  }
  for (const failure of [()=>response({status:403}),()=>{throw new Error('offline');}]) {
    assert.equal(await recordingClient(failure).client.commentPermission('APP-8'), null);
  }
});
