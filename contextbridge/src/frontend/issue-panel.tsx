import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  TextArea,
} from '@forge/react';
import type { CheckReport, ContextPack } from '../core/types';
import { CRITERION_STATUS, DECISION_STATUS, IssueLink, VERDICT, call, shortDate } from './shared';

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Stack space="space.075">
    <Heading size="xsmall">{title}</Heading>
    {children}
  </Stack>
);

const Muted = ({ children }: { children: React.ReactNode }) => (
  <Text size="small" color="color.text.subtle">
    {children}
  </Text>
);

/** What a coding agent receives from get-work-context, laid out for people. */
const ContextView = ({ pack }: { pack: ContextPack }) => {
  const active = pack.decisions.filter((d) => d.status === 'active').length;
  return (
    <Stack space="space.200">
      <Muted>
        {pack.criteria.length} acceptance criteria · {active} active decisions · {pack.conflicts.length} conflicts · {pack.linked.length} linked items
      </Muted>
      {pack.notes.length > 0 && (
        <SectionMessage appearance="information">
          {pack.notes.map((n) => (
            <Text key={n}>{n}</Text>
          ))}
        </SectionMessage>
      )}
      <Section title="Acceptance criteria">
        {pack.criteria.length === 0 && <Muted>None found. Add an "Acceptance criteria" heading with a list to the description.</Muted>}
        {pack.criteria.map((c) => (
          <Stack key={c.id} space="space.025">
            <Inline space="space.075" alignBlock="start" shouldWrap>
              <Lozenge appearance={c.supersededBy ? 'default' : c.amendedBy ? 'moved' : 'new'}>{c.id}</Lozenge>
              {c.supersededBy && <Lozenge appearance="removed">replaced by {c.supersededBy}</Lozenge>}
              {c.amendedBy && (
                <Lozenge appearance="moved">
                  now {c.amendedBy.amount} ({c.amendedBy.ref})
                </Lozenge>
              )}
            </Inline>
            <Text>{c.text}</Text>
          </Stack>
        ))}
      </Section>
      {pack.decisions.length > 0 && (
        <Section title="Decisions, newest first">
          {[...pack.decisions].reverse().map((d) => (
            <Stack key={d.id} space="space.025">
              <Inline space="space.075" alignBlock="center" shouldWrap>
                <Lozenge appearance={d.status === 'active' ? 'success' : 'default'}>{d.id}</Lozenge>
                {d.status === 'superseded' && <Lozenge>replaced by {d.supersededBy}</Lozenge>}
                <Muted>
                  {d.source.issueKey} · {d.source.place}
                  {d.source.author ? ` · ${d.source.author}` : ''}
                  {d.source.date ? ` · ${shortDate(d.source.date)}` : ''}
                </Muted>
              </Inline>
              <Text>{d.text}</Text>
              {d.rationale && <Muted>Reason: {d.rationale}</Muted>}
            </Stack>
          ))}
        </Section>
      )}
      {pack.conflicts.length > 0 && (
        <Section title="Conflicts">
          {pack.conflicts.map((c) => (
            <Stack key={c.id} space="space.025">
              <Text>
                {c.a.ref}
                {c.a.amount ? ` (${c.a.amount})` : ''} vs {c.b.ref}
                {c.b.amount ? ` (${c.b.amount})` : ''}
              </Text>
              <Muted>{c.resolution ?? 'Unresolved: ask the work item owner which one applies.'}</Muted>
            </Stack>
          ))}
        </Section>
      )}
      {pack.requirements.length > 0 && (
        <Section title="Other requirements">
          {pack.requirements.map((r) => (
            <Text key={r.id}>
              {r.id} ({r.source.issueKey}): {r.text}
            </Text>
          ))}
        </Section>
      )}
      {pack.outOfScope.length > 0 && (
        <Section title="Out of scope">
          {pack.outOfScope.map((o) => (
            <Text key={o.text}>{o.text}</Text>
          ))}
        </Section>
      )}
      {pack.linked.length > 0 && (
        <Section title="Linked work items">
          {pack.linked.map((l) => (
            <Inline key={`${l.key}-${l.relationship}`} space="space.075" alignBlock="center" shouldWrap>
              <Muted>{l.relationship}</Muted>
              <IssueLink issueKey={l.key} />
              {l.readable ? <Text>{l.summary}</Text> : <Muted>not readable with your permissions</Muted>}
              {pack.openBlockers.some((b) => b.key === l.key) && <Lozenge appearance="removed">open blocker</Lozenge>}
            </Inline>
          ))}
        </Section>
      )}
    </Stack>
  );
};

const CheckView = ({ report }: { report: CheckReport }) => {
  const verdict = VERDICT[report.verdict];
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={verdict.appearance} isBold>
          {verdict.label}
        </Lozenge>
        <Muted>
          Checked {report.inputKind === 'diff' ? `a diff of ${report.files.length} files` : 'a plan'}
          {report.testFiles.length > 0 ? `, ${report.testFiles.length} with tests` : ''}
        </Muted>
      </Inline>
      <Section title="Acceptance criteria">
        {report.criteria.map((c) => (
          <Stack key={c.id} space="space.025">
            <Inline space="space.075" alignBlock="center" shouldWrap>
              <Lozenge appearance={CRITERION_STATUS[c.status].appearance}>
                {c.id} {CRITERION_STATUS[c.status].label}
              </Lozenge>
              {c.tested === true && <Lozenge appearance="success">tested</Lozenge>}
            </Inline>
            <Text>{c.text}</Text>
            {c.problems.map((p) => (
              <Muted key={p}>{p}</Muted>
            ))}
            {c.evidence.slice(0, 1).map((e) => (
              <Muted key={e.where}>
                {e.where}: {e.text}
              </Muted>
            ))}
          </Stack>
        ))}
      </Section>
      {report.decisions.length > 0 && (
        <Section title="Decisions">
          {report.decisions.map((d) => (
            <Stack key={d.id} space="space.025">
              <Inline space="space.075" alignBlock="center">
                <Lozenge appearance={DECISION_STATUS[d.status].appearance}>
                  {d.id} {DECISION_STATUS[d.status].label}
                </Lozenge>
              </Inline>
              <Text>{d.text}</Text>
              {d.problems.map((p) => (
                <Muted key={p}>{p}</Muted>
              ))}
            </Stack>
          ))}
        </Section>
      )}
      {report.requirementConflicts.length > 0 && (
        <Section title="Other requirements it disagrees with">
          {report.requirementConflicts.map((r) => (
            <Stack key={r.ref} space="space.025">
              <Text>
                {r.ref} ({r.issueKey}): {r.text}
              </Text>
              <Muted>{r.problem}</Muted>
            </Stack>
          ))}
        </Section>
      )}
      {report.nextSteps.length > 0 && (
        <Section title="Next steps">
          {report.nextSteps.map((s) => (
            <Text key={s}>{s}</Text>
          ))}
        </Section>
      )}
      {report.notes.length > 0 && (
        <Stack space="space.025">
          {report.notes.map((n) => (
            <Muted key={n}>{n}</Muted>
          ))}
        </Stack>
      )}
    </Stack>
  );
};

const App = () => {
  const [pack, setPack] = useState<ContextPack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [checking, setChecking] = useState(false);
  const [report, setReport] = useState<CheckReport | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);

  useEffect(() => {
    call<{ pack: ContextPack }>('getIssueContext')
      .then((r) => setPack(r.pack))
      .catch((e: Error) => setError(e.message));
  }, []);

  const check = async () => {
    setChecking(true);
    setCheckError(null);
    try {
      setReport((await call<{ report: CheckReport }>('checkIssue', { implementation: input })).report);
    } catch (e) {
      setCheckError((e as Error).message);
    } finally {
      setChecking(false);
    }
  };

  if (error) {
    return (
      <SectionMessage appearance="error" title="ContextBridge could not read this work item">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!pack) return <Spinner label="Reading the work item and everything linked to it" />;

  return (
    <Tabs id="contextbridge-tabs">
      <TabList>
        <Tab>What the agent sees</Tab>
        <Tab>Check a plan or diff</Tab>
      </TabList>
      <TabPanel>
        <ContextView pack={pack} />
      </TabPanel>
      <TabPanel>
        <Stack space="space.150">
          <Muted>Paste an implementation plan or the output of git diff. ContextBridge compares it with the current criteria and decisions.</Muted>
          <TextArea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            isMonospaced
            minimumRows={8}
            resize="vertical"
            placeholder="diff --git a/src/... or a numbered plan"
          />
          <Inline space="space.100">
            <Button appearance="primary" onClick={check} isDisabled={checking || !input.trim()}>
              {checking ? 'Checking...' : 'Check'}
            </Button>
          </Inline>
          {checkError && (
            <SectionMessage appearance="error">
              <Text>{checkError}</Text>
            </SectionMessage>
          )}
          {report && <CheckView report={report} />}
        </Stack>
      </TabPanel>
    </Tabs>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
