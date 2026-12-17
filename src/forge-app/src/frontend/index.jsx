import { Relay } from './Relay';
/**
 * The issue panel. Renders the same card object the Rovo actions return, so what a
 * judge sees in the demo is exactly what an agent sees through MCP.
 *
 * UI Kit note: every component below is from @forge/react (UI Kit 2). No external
 * CSS, no iframe — that is what makes "Runs on Atlassian" eligibility possible.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  ButtonGroup,
  CodeBlock,
  ErrorMessage,
  Heading,
  HelperMessage,
  Inline,
  Link,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext,
  xcss,
} from '@forge/react';
import { invoke, showFlag } from '@forge/bridge';

const SIGNAL_APPEARANCE = {
  blocker: { appearance: 'removed', emoji: '🔴', label: 'Blocker' },
  risk: { appearance: 'moved', emoji: '🟠', label: 'Risk' },
  hint: { appearance: 'default', emoji: '⚪', label: 'Hint' },
};

/**
 * Band presentation.
 * `lozenge` values are from Lozenge's appearance union; `progress` is restricted to
 * the three values ProgressBar accepts ('default' | 'success' | 'inverse'). Keeping
 * the two separate is deliberate — passing a Lozenge value to ProgressBar throws.
 */
const BAND_APPEARANCE = {
  ready: { lozenge: 'success', progress: 'success', label: 'Ready to start' },
  'needs-work': { lozenge: 'moved', progress: 'default', label: 'Needs work' },
  'not-ready': { lozenge: 'removed', progress: 'default', label: 'Not ready' },
};

const headerStyles = xcss({
  paddingBlock: 'space.100',
  paddingInline: 'space.100',
});

const signalStyles = xcss({
  paddingBlock: 'space.100',
  borderBottomWidth: 'border.width',
  borderBottomStyle: 'solid',
  borderBottomColor: 'color.border',
});

function SignalRow({ signal }) {
  const style = SIGNAL_APPEARANCE[signal.severity] ?? SIGNAL_APPEARANCE.hint;
  return (
    <Box xcss={signalStyles}>
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center">
          <Text>{style.emoji}</Text>
          <Text weight="semibold">{signal.title}</Text>
          <Lozenge appearance={style.appearance}>{style.label}</Lozenge>
          <Text size="small" color="color.text.subtlest">
            {signal.field}
          </Text>
        </Inline>
        <Text size="small">{signal.detail}</Text>
        <Text size="small" color="color.text.subtlest">
          Evidence: {signal.evidence}
        </Text>
      </Stack>
    </Box>
  );
}

function CardView({ card, onRefresh }) {
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState(null);
  // A ref, not state: `setPosting(true)` only disables the button on the next commit, so
  // two clicks inside one render both reached invoke('postCard') and Jira got two comments.
  // A ref is written synchronously, so the second click sees it and returns.
  const postingRef = useRef(false);
  const band = BAND_APPEARANCE[card.readiness.band] ?? BAND_APPEARANCE['needs-work'];

  const post = useCallback(async () => {
    if (postingRef.current) return;
    postingRef.current = true;
    setPosting(true);
    setPostError(null);
    try {
      const result = await invoke('postCard', { issueKey: card.issue.key });
      if (!result?.ok) {
        setPostError(result?.message ?? 'Could not post the comment.');
        return;
      }
      await showFlag({
        id: `context-card-posted-${result.issueKey}`,
        title: 'Context card posted',
        description: `The card is now a comment on ${result.issueKey}.`,
        type: 'success',
      });
      onRefresh?.();
    } catch (error) {
      setPostError(error?.message ?? 'Could not post the comment.');
    } finally {
      // Released in `finally` so one failure does not leave the button permanently dead.
      postingRef.current = false;
      setPosting(false);
    }
  }, [card.issue.key, onRefresh]);

  return (
    <Stack space="space.200">
      <Box xcss={headerStyles}>
        <Stack space="space.100">
          {/* Jira already renders the manifest `title` as the panel heading, so a second
              "Context Card" heading here shows the name twice. The band and the score are
              what this row is for. */}
          <Inline space="space.100" alignBlock="center" spread="space-between">
            <Lozenge appearance={band.lozenge}>{band.label}</Lozenge>
            {/* Badge renders numbers and caps at `max` (default 99), so pass the number
                with max=100 and keep "/100" as separate text. */}
            <Inline space="space.025" alignBlock="center">
              <Badge max={100}>{card.readiness.score}</Badge>
              <Text size="small" color="color.text.subtlest">
                /100
              </Text>
            </Inline>
          </Inline>
          {/* ProgressBar takes 0..1, our score is 0..100. */}
          <ProgressBar
            value={card.readiness.score / 100}
            appearance={band.progress}
            ariaLabel={`Decision readiness ${card.readiness.score} of 100`}
          />
          <Text weight="semibold">{card.verdict}</Text>
          <Inline space="space.100">
            <Text size="small">
              {card.readiness.blockers} blocker(s) · {card.readiness.risks} risk(s) ·{' '}
              {card.readiness.hints} hint(s)
            </Text>
          </Inline>
        </Stack>
      </Box>

      <Relay key={card.issue.key} issueKey={card.issue.key} />

      {card.signals.length === 0 ? (
        <SectionMessage appearance="success" title="No context gaps">
          <Text>
            This issue answers who owns it, what changes, why it matters, and what done
            looks like.
          </Text>
        </SectionMessage>
      ) : (
        <Stack space="space.0">
          {card.signals.map((signal) => (
            <SignalRow key={signal.id} signal={signal} />
          ))}
        </Stack>
      )}

      {card.followUps.length > 0 && (
        <Stack space="space.100">
          <Heading size="small">Ask before starting</Heading>
          <List>
            {card.followUps.map((q) => (
              <ListItem key={q.question}>
                <Stack space="space.0">
                  <Text>{q.question}</Text>
                  <Text size="small" color="color.text.subtlest">
                    Fills {q.field} · {q.because}
                  </Text>
                </Stack>
              </ListItem>
            ))}
          </List>
        </Stack>
      )}

      {postError && <ErrorMessage>{postError}</ErrorMessage>}

      <ButtonGroup>
        <LoadingButton
          appearance="primary"
          isLoading={posting}
          onClick={post}
          isDisabled={posting}
        >
          Post as comment
        </LoadingButton>
        <Button appearance="default" onClick={onRefresh} isDisabled={posting}>
          Refresh
        </Button>
      </ButtonGroup>

      <HelperMessage>
        Built from the issue fields only. No model call, no external network, identical
        result every time.
      </HelperMessage>
    </Stack>
  );
}

function Panel() {
  const context = useProductContext();
  // `useProductContext` resolves asynchronously, so `context` is undefined on the first
  // render. Treating that as "no issue" set an error state immediately and flashed a red
  // box on every open, while the loading branch below could never render. `pending` keeps
  // the two cases apart: the context has not arrived yet, versus the context says there
  // is no issue to read.
  const [state, setState] = useState({ status: 'pending' });

  const load = useCallback(async () => {
    if (context === undefined) {
      setState({ status: 'pending' });
      return;
    }
    const issueKey = context?.extension?.issue?.key;
    if (!issueKey) {
      setState({
        status: 'error',
        message: 'Open this panel from a Jira issue to generate its context card.',
      });
      return;
    }
    setState({ status: 'loading' });
    try {
      const result = await invoke('getCard', { issueKey });
      if (!result?.ok) {
        setState({ status: 'error', message: result?.message ?? 'Could not build the card.' });
        return;
      }
      setState({ status: 'ready', card: result.card });
    } catch (error) {
      setState({ status: 'error', message: error?.message ?? 'Could not build the card.' });
    }
  }, [context]);

  useEffect(() => {
    load();
  }, [load]);

  if (state.status === 'pending' || state.status === 'loading') {
    return (
      <Box xcss={headerStyles}>
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" />
          <Text>Reading the issue…</Text>
        </Inline>
      </Box>
    );
  }

  if (state.status === 'error') {
    return (
      <Box xcss={headerStyles}>
        <Stack space="space.100">
          <SectionMessage appearance="error" title="Context Card could not load">
            <Text>{state.message}</Text>
          </SectionMessage>
          <Button appearance="default" onClick={load}>
            Try again
          </Button>
        </Stack>
      </Box>
    );
  }

  return <CardView card={state.card} onRefresh={load} />;
}

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>,
);
