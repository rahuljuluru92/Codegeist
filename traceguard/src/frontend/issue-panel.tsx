import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Checkbox,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { rovo, view } from '@forge/bridge';
import type { Classification } from '../engine/fromJira';
import type { Gap, IssueTrace, Role, SafetyClass } from '../engine/types';
import { AGENT } from '../shared/constants';
import { IssueLink, SEVERITY, TEST_RESULT, call, type LozengeAppearance } from './shared';

interface Option<T> {
  label: string;
  value: T;
}

const ROLES: Array<Option<Role | null>> = [
  { label: 'Not tracked', value: null },
  { label: 'Software requirement', value: 'requirement' },
  { label: 'Verification test', value: 'test' },
  { label: 'Risk control', value: 'risk_control' },
];
const CLASSES: Array<Option<SafetyClass | null>> = [
  { label: 'Not classified (treated as C)', value: null },
  { label: 'A: no injury possible', value: 'A' },
  { label: 'B: non-serious injury possible', value: 'B' },
  { label: 'C: serious injury or death possible', value: 'C' },
];

/** After handing over to Rovo, how often and how many times to look for the test it creates (3 minutes in all). */
const ROVO_CHECK_MS = 5000;
const ROVO_CHECKS = 36;

/** True when the fix is a new or newly linked test. */
const needsTest = (gap: Gap) => gap.code === 'NO_TEST' || (gap.code === 'RISK_CONTROL_UNVERIFIED' && gap.relatedKeys.length === 0);
const needsLink = (gap: Gap) => needsTest(gap) || gap.code === 'NO_RISK_CONTROL' || gap.code === 'ORPHAN_TEST';

/** How the issue is classified now, according to its labels. */
function classificationOf(trace: IssueTrace | null): Classification {
  return {
    role: trace?.role ?? null,
    safetyClass: trace?.classified ? trace.safetyClass : null,
    testFailed: trace?.testResult === 'failed',
  };
}

const Evidence = ({ title, items }: { title: string; items: Array<{ key: string; status?: { label: string; appearance: LozengeAppearance } }> }) =>
  items.length === 0 ? null : (
    <Stack space="space.050">
      <Text size="small" color="color.text.subtle">
        {title}
      </Text>
      {items.map((item) => (
        <Inline key={item.key} space="space.100" alignBlock="center">
          <IssueLink issueKey={item.key} />
          {item.status && <Lozenge appearance={item.status.appearance}>{item.status.label}</Lozenge>}
        </Inline>
      ))}
    </Stack>
  );

const Panel = () => {
  const context = useProductContext();
  const issueKey: string | undefined = context?.extension?.issue?.key;

  // undefined until loaded; null when TraceGuard does not track this issue.
  const [trace, setTrace] = useState<IssueTrace | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // What the user just chose, shown until Jira has saved it.
  const [draft, setDraft] = useState<Classification | null>(null);
  const [canAskRovo, setCanAskRovo] = useState(false);
  // The number of linked tests when the user asked Rovo for one; null when not waiting.
  const [testsBeforeRovo, setTestsBeforeRovo] = useState<number | null>(null);

  useEffect(() => {
    if (!issueKey) return;
    call<IssueTrace | null>('getIssueTrace')
      .then(setTrace)
      .catch((e: Error) => setError(e.message));
    rovo
      .isEnabled()
      .then(setCanAskRovo)
      .catch(() => setCanAskRovo(false));
  }, [issueKey]);

  // Rovo creates the test outside this panel, so check for it until it appears.
  useEffect(() => {
    if (testsBeforeRovo === null) return;
    let checksLeft = ROVO_CHECKS;
    const timer = setInterval(async () => {
      const latest = checksLeft-- > 0 ? await call<IssueTrace | null>('getIssueTrace').catch(() => null) : null;
      if (latest && latest.tests.length > testsBeforeRovo) {
        setTrace(latest);
        view.refresh().catch(() => undefined);
        setTestsBeforeRovo(null);
      } else if (checksLeft <= 0) {
        setTestsBeforeRovo(null);
      }
    }, ROVO_CHECK_MS);
    return () => clearInterval(timer);
  }, [testsBeforeRovo]);

  const save = async (action: () => Promise<IssueTrace | null>) => {
    setSaving(true);
    setError(null);
    try {
      setTrace(await action());
      // Shows the new labels elsewhere on the issue. The change is already saved if this fails.
      view.refresh().catch(() => undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDraft(null);
      setSaving(false);
    }
  };

  const classify = (change: Partial<Classification>) => {
    const next = { ...classificationOf(trace ?? null), ...change };
    setDraft(next);
    save(() => call<IssueTrace | null>('classifyIssue', { ...next }));
  };

  if (trace === undefined) {
    return error ? (
      <SectionMessage appearance="error" title="TraceGuard could not read this issue">
        <Text>{error}</Text>
      </SectionMessage>
    ) : (
      <Spinner label="Checking evidence" />
    );
  }

  const chosen = draft ?? classificationOf(trace);
  const draftTest = async () => {
    try {
      await rovo.open({
        type: 'forge',
        agentKey: AGENT.key,
        agentName: AGENT.name,
        prompt: `Create the missing verification test for ${issueKey}.`,
      });
      setTestsBeforeRovo(trace?.tests.length ?? 0);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const fixFor = (gap: Gap) => {
    if (needsTest(gap) && canAskRovo) {
      return (
        <Button spacing="compact" onClick={draftTest}>
          Create test with Rovo
        </Button>
      );
    }
    if (gap.code === 'NO_APPROVAL' || gap.code === 'STALE_APPROVAL') {
      return (
        <Button spacing="compact" isDisabled={saving} onClick={() => save(() => call<IssueTrace | null>('approveIssue'))}>
          {gap.code === 'STALE_APPROVAL' ? 'Re-approve' : 'Approve'}
        </Button>
      );
    }
    return null;
  };

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Label labelFor="tg-role">Role</Label>
        <Select
          inputId="tg-role"
          options={ROLES}
          value={ROLES.find((o) => o.value === chosen.role)}
          onChange={(o: Option<Role | null>) => classify({ role: o.value })}
          isDisabled={saving}
        />
        {!chosen.role && <HelperMessage>Choose a role to include this work item in the release readiness check.</HelperMessage>}
      </Stack>

      {chosen.role === 'requirement' && (
        <Stack space="space.050">
          <Label labelFor="tg-class">Safety class</Label>
          <Select
            inputId="tg-class"
            options={CLASSES}
            value={CLASSES.find((o) => o.value === chosen.safetyClass)}
            onChange={(o: Option<SafetyClass | null>) => classify({ safetyClass: o.value })}
            isDisabled={saving}
          />
        </Stack>
      )}

      {chosen.role === 'test' && (
        <Stack space="space.050">
          <Checkbox
            label="This test failed"
            isChecked={chosen.testFailed === true}
            isDisabled={saving}
            onChange={() => classify({ testFailed: !chosen.testFailed })}
          />
          <HelperMessage>Otherwise it counts as passed once its status is Done.</HelperMessage>
        </Stack>
      )}

      {error && (
        <SectionMessage appearance="error" title="That did not work">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {saving && !trace && <Spinner label="Saving" />}

      {trace && (
        <Stack space="space.200">
          <Stack space="space.150">
            <Inline space="space.100" alignBlock="center">
              <Heading size="xsmall">Missing evidence</Heading>
              {saving && <Spinner size="small" label="Saving" />}
            </Inline>
            {trace.gaps.length === 0 && <Text>None found for this issue.</Text>}
            {trace.gaps.map((gap) => (
              <Stack key={gap.code} space="space.075" alignInline="start">
                <Lozenge appearance={SEVERITY[gap.severity]}>{gap.severity}</Lozenge>
                <Text>{gap.message}</Text>
                {fixFor(gap)}
              </Stack>
            ))}
            {trace.gaps.some(needsLink) && (
              <HelperMessage>To add evidence you already have, link the work items in Jira. Any link type counts.</HelperMessage>
            )}
          </Stack>

          <Evidence title="Verifies" items={trace.role === 'test' ? [...trace.requirements, ...trace.riskControls.map(({ key }) => ({ key }))] : []} />
          <Evidence title="Protects" items={trace.role === 'risk_control' ? trace.requirements : []} />
          <Evidence title="Tests" items={trace.role === 'test' ? [] : trace.tests.map((t) => ({ key: t.key, status: TEST_RESULT[t.result] }))} />
          <Evidence
            title="Risk controls"
            items={
              trace.role === 'requirement'
                ? trace.riskControls.map((rc) => ({
                    key: rc.key,
                    status: rc.verified ? { label: 'verified', appearance: 'success' } : { label: 'unverified', appearance: 'moved' },
                  }))
                : []
            }
          />
          {trace.approval === 'approved' && trace.approvedAt && (
            <Text size="small" color="color.text.subtle">{`Approved ${new Date(trace.approvedAt).toLocaleString()}`}</Text>
          )}
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>,
);
