import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  HorizontalBarChart,
  Inline,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  useProductContext,
  xcss,
} from '@forge/react';
import type { Gap, GapCode, ReadinessReport, RequirementTrace, Verdict } from '../engine/types';
import { DEMO_VERSION } from '../shared/constants';
import type { CreateDemoResult, FinishDemoResult } from '../demo/seed';
import { IssueLink, SEVERITY, TEST_RESULT, call, type LozengeAppearance } from './shared';

/** Each finishDemoData call is time-boxed; a few rounds are enough even on a slow site. */
const MAX_FINISH_ROUNDS = 4;

interface VersionInfo {
  id: string;
  name: string;
  released: boolean;
}
interface Option {
  label: string;
  value: string;
}

const ALL: Option = { label: 'All requirements in this project', value: '' };

const VERDICT: Record<Verdict, { label: string; appearance: LozengeAppearance; text: string }> = {
  READY: { label: 'Ready', appearance: 'success', text: 'No critical or major evidence gaps found.' },
  AT_RISK: { label: 'At risk', appearance: 'moved', text: 'Major evidence gaps need attention before release.' },
  BLOCKED: { label: 'Blocked', appearance: 'removed', text: 'Critical evidence gaps block this release.' },
};
// Short labels for the "where is evidence missing" chart, in severity order.
const GAP_LABEL: Record<GapCode, string> = {
  TEST_FAILED: 'Test failed',
  NO_TEST: 'No test',
  NO_RISK_CONTROL: 'No risk control',
  TEST_NOT_RUN: 'Test not run',
  STALE_APPROVAL: 'Stale approval',
  NO_APPROVAL: 'Not approved',
  RISK_CONTROL_UNVERIFIED: 'Risk control unverified',
  UNCLASSIFIED: 'Unclassified',
  ORPHAN_TEST: 'Orphan test',
};

const card = xcss({
  padding: 'space.200',
  borderRadius: 'border.radius.200',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  minWidth: '140px',
});

// Side by side when there is room; the chart drops below the table when the page is narrow (e.g. Rovo panel open).
const gapTable = xcss({ flexGrow: '1', width: 'calc(100% - 300px)', minWidth: '420px' });

const Stat = ({ label, value, children }: { label: string; value?: string | number; children?: React.ReactNode }) => (
  <Box xcss={card}>
    <Stack space="space.050">
      <Text size="small" color="color.text.subtle">
        {label}
      </Text>
      {children ?? <Heading size="large">{String(value)}</Heading>}
    </Stack>
  </Box>
);

function gapRows(gaps: Gap[]) {
  return gaps.map((g, i) => ({
    key: `${g.issueKey}-${g.code}-${i}`,
    cells: [
      { key: 'sev', content: <Lozenge appearance={SEVERITY[g.severity]}>{g.severity}</Lozenge> },
      { key: 'issue', content: <IssueLink issueKey={g.issueKey} /> },
      { key: 'detail', content: <Text>{g.message}</Text> },
    ],
  }));
}

function matrixRows(reqs: RequirementTrace[], onApprove: (key: string) => void, approving: string | null) {
  return reqs.map((r) => {
    const worst = r.gaps[0]?.severity;
    return {
      key: r.key,
      cells: [
        {
          key: 'req',
          content: (
            <Stack space="space.025">
              <IssueLink issueKey={r.key} />
              <Text size="small">{r.summary}</Text>
            </Stack>
          ),
        },
        {
          key: 'class',
          content: (
            <Lozenge appearance={r.classified ? 'default' : 'moved'}>{r.classified ? `Class ${r.safetyClass}` : 'Unclassified'}</Lozenge>
          ),
        },
        {
          key: 'tests',
          content:
            r.tests.length === 0 ? (
              <Lozenge appearance="removed">none</Lozenge>
            ) : (
              <Stack space="space.050">
                {r.tests.map((t) => (
                  <Inline key={t.key} space="space.050" alignBlock="center">
                    <IssueLink issueKey={t.key} />
                    <Lozenge appearance={TEST_RESULT[t.result].appearance}>{TEST_RESULT[t.result].label}</Lozenge>
                  </Inline>
                ))}
              </Stack>
            ),
        },
        {
          key: 'rc',
          content:
            r.riskControls.length === 0 ? (
              <Lozenge appearance={r.safetyClass === 'A' ? 'default' : 'removed'}>{r.safetyClass === 'A' ? 'n/a' : 'none'}</Lozenge>
            ) : (
              <Stack space="space.050">
                {r.riskControls.map((rc) => (
                  <Inline key={rc.key} space="space.050" alignBlock="center">
                    <IssueLink issueKey={rc.key} />
                    <Lozenge appearance={rc.verified ? 'success' : 'moved'}>{rc.verified ? 'verified' : 'unverified'}</Lozenge>
                  </Inline>
                ))}
              </Stack>
            ),
        },
        {
          key: 'approval',
          content: (
            <Stack space="space.050">
              <Lozenge appearance={r.approval === 'approved' ? 'success' : r.approval === 'stale' ? 'moved' : 'removed'}>
                {r.approval}
              </Lozenge>
              {r.approval !== 'approved' && (
                <Button spacing="compact" isDisabled={approving !== null} onClick={() => onApprove(r.key)}>
                  {approving === r.key ? 'Approving…' : r.approval === 'stale' ? 'Re-approve' : 'Approve'}
                </Button>
              )}
            </Stack>
          ),
        },
        {
          key: 'status',
          content: worst ? (
            <Lozenge appearance={SEVERITY[worst]}>{`${r.gaps.length} gap${r.gaps.length > 1 ? 's' : ''}`}</Lozenge>
          ) : (
            <Lozenge appearance="success">traced</Lozenge>
          ),
        },
      ],
    };
  });
}

const App = () => {
  const context = useProductContext();
  const projectKey: string | undefined = context?.extension?.project?.key;

  const [versions, setVersions] = useState<Option[]>([ALL]);
  const [selected, setSelected] = useState<Option | null>(null);
  const [report, setReport] = useState<ReadinessReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ title: string; body: string; warn?: boolean } | null>(null);
  // The step being loaded, shown on the button; null when idle.
  const [seeding, setSeeding] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);

  const loadVersions = useCallback(async (): Promise<Option> => {
    const list = await call<VersionInfo[]>('getVersions');
    const options = [ALL, ...list.map((v) => ({ label: v.released ? `${v.name} (released)` : v.name, value: v.name }))];
    setVersions(options);
    const preferred =
      options.find((o) => o.value === DEMO_VERSION) ?? options.find((o, i) => i > 0 && !o.label.endsWith('(released)')) ?? ALL;
    return preferred;
  }, []);

  // reconcileIssueIds: issues written moments ago, so Jira's lagging search index still returns them.
  const loadReport = useCallback(async (version: Option, reconcileIssueIds: string[] = []) => {
    setLoading(true);
    setError(null);
    try {
      setReport(await call<ReadinessReport>('getReport', { version: version.value, reconcileIssueIds }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!projectKey) return;
    (async () => {
      try {
        const initial = await loadVersions();
        setSelected(initial);
        await loadReport(initial);
      } catch (e) {
        setError((e as Error).message);
        setLoading(false);
      }
    })();
  }, [projectKey, loadVersions, loadReport]);

  const onSelect = (option: Option | null) => {
    const next = option ?? ALL;
    setSelected(next);
    loadReport(next);
  };

  const onLoadDemo = async () => {
    setSeeding('Creating demo issues…');
    setNotice(null);
    try {
      const created = await call<CreateDemoResult>('createDemoIssues');

      // Links, test results and approvals. Each call does what it can in its time budget.
      setSeeding('Linking evidence…');
      const done = { links: 0, transitioned: 0, approved: 0 };
      const warnings = new Set(created.warnings);
      let remaining = 0;
      for (let round = 0; round < MAX_FINISH_ROUNDS; round++) {
        const res = await call<FinishDemoResult>('finishDemoData', { issueIds: created.issueIds });
        done.links += res.links;
        done.transitioned += res.transitioned;
        done.approved += res.approved;
        res.warnings.forEach((w) => warnings.add(w));
        remaining = res.remaining;
        if (remaining === 0) break;
      }

      setSeeding('Evaluating…');
      const initial = await loadVersions();
      setSelected(initial);
      await loadReport(initial, created.issueIds);

      const didWork = done.links + done.transitioned + done.approved > 0;
      const warningText = [...warnings].join(' ');
      if (remaining > 0) {
        setNotice({
          title: 'Demo data is partly loaded',
          body: `Jira was slow, so ${remaining} steps are left. Click Load demo data again to finish. ${warningText}`,
          warn: true,
        });
      } else if (created.alreadyLoaded && !didWork) {
        setNotice({
          title: 'Demo data is already loaded',
          body: warningText || 'Issues labelled tg-demo already exist in this project.',
          warn: warnings.size > 0,
        });
      } else {
        setNotice({
          title: created.alreadyLoaded
            ? 'Finished loading the demo data'
            : `Loaded ${created.created} demo issues and ${done.links} trace links`,
          body: warningText || `Release "${created.version ?? DEMO_VERSION}" is ready to review.`,
          warn: warnings.size > 0,
        });
      }
    } catch (e) {
      setNotice({ title: 'Could not load demo data', body: (e as Error).message, warn: true });
    } finally {
      setSeeding(null);
    }
  };

  const onApprove = async (issueKey: string) => {
    setApproving(issueKey);
    try {
      const { issueId } = await call<{ issueId?: string }>('approveRequirement', { issueKey });
      await loadReport(selected ?? ALL, issueId ? [issueId] : []);
    } catch (e) {
      setNotice({ title: `Could not approve ${issueKey}`, body: (e as Error).message, warn: true });
    } finally {
      setApproving(null);
    }
  };

  if (!projectKey) return <Spinner label="Loading project" />;

  const isEmpty = report !== null && report.counts.requirements === 0;
  const verdict = report ? VERDICT[report.verdict] : null;
  const gapTypeData = report
    ? (Object.keys(GAP_LABEL) as GapCode[])
        .map((code) => ({ type: GAP_LABEL[code], count: report.gaps.filter((g) => g.code === code).length }))
        .filter((d) => d.count > 0)
        // Most frequent first, ties in severity order; the chart draws the last row at the top.
        .sort((a, b) => b.count - a.count)
        .reverse()
    : [];

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center" shouldWrap rowSpace="space.100">
        <Text color="color.text.subtle">Audit readiness and requirements traceability for medical device software</Text>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Box xcss={xcss({ minWidth: '260px' })}>
            <Select
              options={versions}
              value={selected ?? ALL}
              onChange={(o: Option | null) => onSelect(o)}
              isDisabled={loading || seeding !== null}
            />
          </Box>
          <Button onClick={() => loadReport(selected ?? ALL)} isDisabled={loading || seeding !== null}>
            Refresh
          </Button>
          <Button appearance={isEmpty ? 'primary' : 'default'} onClick={onLoadDemo} isDisabled={seeding !== null}>
            {seeding ?? 'Load demo data'}
          </Button>
        </Inline>
      </Inline>

      {notice && (
        <SectionMessage appearance={notice.warn ? 'warning' : 'success'} title={notice.title}>
          <Text>{notice.body}</Text>
        </SectionMessage>
      )}
      {error && (
        <SectionMessage appearance="error" title="TraceGuard could not read this project">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {loading && !report && <Spinner label="Evaluating traceability" size="large" />}

      {isEmpty && (
        <EmptyState
          header="No TraceGuard requirements in this release yet"
          description="Open a work item and choose its role in the TraceGuard panel, then link tests and risk controls to your requirements. Or click Load demo data to create a sample medical device release."
        />
      )}

      {report && !isEmpty && verdict && (
        <Stack space="space.300">
          <Inline space="space.200" shouldWrap>
            <Stat label="Release verdict">
              <Stack space="space.050">
                <Lozenge appearance={verdict.appearance} isBold>
                  {verdict.label}
                </Lozenge>
                <Text size="small">{verdict.text}</Text>
              </Stack>
            </Stat>
            <Stat label="Traceability">
              <Stack space="space.075">
                <Heading size="large">{`${report.traceabilityPct}%`}</Heading>
                <ProgressBar
                  value={report.traceabilityPct / 100}
                  appearance={report.verdict === 'READY' ? 'success' : 'default'}
                  ariaLabel="Traceability"
                />
              </Stack>
            </Stat>
            <Stat label="Critical gaps" value={report.counts.critical} />
            <Stat label="Major gaps" value={report.counts.major} />
            <Stat label="Evidence in scope">
              <Text>
                <Strong>{report.counts.requirements}</Strong> requirements · <Strong>{report.counts.tests}</Strong> tests ·{' '}
                <Strong>{report.counts.riskControls}</Strong> risk controls
              </Text>
            </Stat>
          </Inline>

          <Tabs id="traceguard-tabs">
            <TabList>
              <Tab>{`Evidence gaps (${report.gaps.length})`}</Tab>
              <Tab>Traceability matrix</Tab>
            </TabList>
            <TabPanel>
              <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
                {report.gaps.length === 0 ? (
                  <SectionMessage appearance="success" title="No evidence gaps">
                    <Text>Every requirement in scope is tested, risk-controlled where required, and approved.</Text>
                  </SectionMessage>
                ) : (
                  <Inline space="space.300" alignBlock="start" shouldWrap rowSpace="space.300">
                    <Box xcss={gapTable}>
                      <DynamicTable
                        head={{
                          cells: [
                            { key: 'sev', content: 'Severity', width: 14 },
                            { key: 'issue', content: 'Issue', width: 14 },
                            { key: 'detail', content: 'What is missing', width: 72 },
                          ],
                        }}
                        rows={gapRows(report.gaps)}
                        rowsPerPage={15}
                      />
                    </Box>
                    {gapTypeData.length > 0 && (
                      <Box xcss={xcss({ minWidth: '260px' })}>
                        <HorizontalBarChart
                          data={gapTypeData}
                          xAccessor="type"
                          yAccessor="count"
                          title="Where evidence is missing"
                          width={260}
                          height={Math.max(180, 60 + gapTypeData.length * 32)}
                        />
                      </Box>
                    )}
                  </Inline>
                )}
              </Box>
            </TabPanel>
            <TabPanel>
              <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
                <DynamicTable
                  head={{
                    cells: [
                      { key: 'req', content: 'Requirement', width: 30 },
                      { key: 'class', content: 'Safety class', width: 12 },
                      { key: 'tests', content: 'Verification tests', width: 18 },
                      { key: 'rc', content: 'Risk controls', width: 16 },
                      { key: 'approval', content: 'Approval', width: 12 },
                      { key: 'status', content: 'Status', width: 12 },
                    ],
                  }}
                  rows={matrixRows(report.requirements, onApprove, approving)}
                  rowsPerPage={20}
                />
              </Box>
            </TabPanel>
          </Tabs>

          <Text size="small" color="color.text.subtlest">
            {`Generated ${new Date(report.generatedAt).toLocaleString()}. TraceGuard helps reviewers find missing evidence. It does not certify compliance with IEC 62304, ISO 14971 or any regulation.`}
          </Text>
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
