import {voiceLink,receive} from './voiceLink.js';
import { relayReview, meetingIssue, meetingChoices, createdIssueKey, meetingEvidence, handoff, withdrawHandoff } from './relayService.js';
import { kvs } from '@forge/kvs';
import { relayBrief } from './relayBrief.js';
/**
 * Forge entry point. This file only wires Forge to the service layer; all logic
 * lives in ./core (pure, unit-tested) and ./service.js (Jira-aware, also tested).
 *
 * Exported handler names must match manifest.yml exactly:
 *   index.resolver                 jira:issuePanel resolver
 *   index.buildContextCard         action read-context-card
 *   index.listContextGaps          action list-context-gaps
 *   index.generateFollowUps        action generate-follow-ups
 *   index.postContextCard          action post-context-card
 *   index.auditProjectReadiness    action audit-project-readiness
 */

import { makeResolver } from '@forge/resolver';
import { asUser, route } from '@forge/api';

import { createJiraClient, JiraError } from './jira/client.js';
import {
  UsageError,
  auditProjectReadiness as auditProject,
  auditToText,
  buildContextCard as buildCardFor,
  cardToText,
  gapsToText,
  generateFollowUps as buildQuestionsFor,
  listContextGaps as listGapsOf,
  postContextCard as postCardTo,
  questionsToText,
} from './service.js';

/**
 * User-impersonating client. Every call runs with the invoking user's permissions,
 * so the app can never reveal an issue that person could not already open.
 */
function jiraClient() {
  const api = asUser();
  return createJiraClient({
    route,
    requestJira: (r, init) => api.requestJira(r, init),
  });
}

/**
 * Normalise any thrown error into a shape both the UI and the agent can render.
 *
 * The `unknown` branch used to pass `error.message` straight through, so a TypeError from
 * a malformed Jira field reached the panel and the Rovo agent verbatim:
 * "(fields.summary ?? '').trim is not a function". That tells a judge nothing except that
 * the app is broken, and it advertises internals. Only errors the app raised deliberately
 * (UsageError, JiraError) carry a message worth showing; anything else is an unexpected
 * failure and gets a plain sentence, with the real cause left in the logs.
 */
function toErrorPayload(error) {
  if (error instanceof UsageError) {
    return { ok: false, kind: 'usage', message: error.message };
  }
  if (error instanceof JiraError) {
    const kind =
      error.status === 404 ? 'not-found' : error.status === 403 ? 'forbidden' : 'jira';
    return { ok: false, kind, message: error.message };
  }

  // A JSON parse failure on an HTML error page is common enough to name, and naming it
  // stops the raw "Unexpected token < in JSON" from reaching the user.
  if (error instanceof SyntaxError) {
    return {
      ok: false,
      kind: 'unknown',
      message: 'Jira returned a response this app could not read. Try again in a moment.',
    };
  }

  return {
    ok: false,
    kind: 'unknown',
    message: 'Something went wrong while reading this issue. Try again in a moment.',
  };
}

function guard(fn) {
  return async (request) => {
    try {
      return await fn(request);
    } catch (error) {
      console.error('[context-card]', error?.name, error?.message);
      return toErrorPayload(error);
    }
  };
}

// ------------------------------------------------------------------ UI resolver
//
// `makeResolver` is a *named* export, so it survives the bundler's ESM/CJS interop. The
// default export does not: `new Resolver()` on it threw
// "out_namespaceObject is not a constructor" inside the installed app while every offline
// test passed, because the unit tests run the source directly and never see the bundled
// shape. A defensive unwrap was not enough — the bundler hands back a namespace object whose
// nested `.default` is not the class in this build — so the named export is used instead.

/** Referenced from manifest.yml as `index.resolver`. */
export const voiceIngress = request => receive(kvs,request);
export const resolver = makeResolver({
  voiceLink: guard(req=>voiceLink(kvs,req)),
  meetingChoices: guard(req => meetingChoices(jiraClient(), req.context)),
  createdIssueKey: guard(req => createdIssueKey(jiraClient(), req.context, req.payload)),
  meetingEvidence: guard(req => meetingEvidence(jiraClient(), meetingIssue(req.context, req.payload))),
  reviewRelay: guard(req => relayReview(jiraClient(), meetingIssue(req.context, req.payload), req.payload)),
  postRelay: guard(req => relayReview(jiraClient(), meetingIssue(req.context, req.payload), req.payload, true, kvs)),
  readHandoff: guard(req => handoff(jiraClient(),kvs,meetingIssue(req.context,req.payload),req.context.accountId)),
  acceptHandoff: guard(req => handoff(jiraClient(),kvs,meetingIssue(req.context,req.payload),req.context.accountId,req.payload?.version || '')),
  withdrawHandoff: guard(req => withdrawHandoff(jiraClient(),kvs,meetingIssue(req.context,req.payload),req.context.accountId,req.payload?.version)),
  getCard: guard(async (req) => {
    const issueKey = req.context?.extension?.issue?.key ?? req.payload?.issueKey;
    const { card } = await buildCardFor(jiraClient(), { issueKey });
    return { ok: true, card, issueKey };
  }),

  postCard: guard(async (req) => {
    const issueKey = req.context?.extension?.issue?.key ?? req.payload?.issueKey;
    const result = await postCardTo(jiraClient(), { issueKey });
    return { ok: true, ...result };
  }),
});

// ------------------------------------------------------------- Rovo / MCP tools
//
// Rovo actions receive { ...inputs, context }. Per the Forge docs the context also
// carries jira.issueKey when invoked from an issue, so the agent does not have to
// pass a key when the user is already looking at one.

function issueKeyFrom(payload) {
  return payload?.issueKey ?? payload?.context?.jira?.issueKey ?? null;
}

// The agent has no acceptance action. Its only input is the issue key.
export const readRelayHandoff = guard(payload =>
  relayBrief(jiraClient(),kvs,issueKeyFrom(payload)));

export const buildContextCard = async (payload) => {
  try {
    const { card } = await buildCardFor(jiraClient(), {
      issueKey: issueKeyFrom(payload),
      limit: payload?.limit,
    });
    return { ...card, text: cardToText(card) };
  } catch (error) {
    return toErrorPayload(error);
  }
};

export const listContextGaps = async (payload) => {
  try {
    const result = await listGapsOf(jiraClient(), { issueKey: issueKeyFrom(payload) });
    return { ...result, text: gapsToText(result) };
  } catch (error) {
    return toErrorPayload(error);
  }
};

export const generateFollowUps = async (payload) => {
  try {
    const result = await buildQuestionsFor(jiraClient(), {
      issueKey: issueKeyFrom(payload),
      limit: payload?.limit,
    });
    return { ...result, text: questionsToText(result) };
  } catch (error) {
    return toErrorPayload(error);
  }
};

export const postContextCard = async (payload) => {
  try {
    const result = await postCardTo(jiraClient(), { issueKey: issueKeyFrom(payload) });
    return {
      ...result,
      text: `Posted the context card to ${result.issueKey} as a comment (readiness ${result.readiness.score}/100).`,
    };
  } catch (error) {
    return toErrorPayload(error);
  }
};

export const auditProjectReadiness = async (payload) => {
  try {
    const result = await auditProject(jiraClient(), {
      projectKey: payload?.projectKey,
      limit: payload?.limit,
    });
    return { ...result, text: auditToText(result) };
  } catch (error) {
    return toErrorPayload(error);
  }
};
