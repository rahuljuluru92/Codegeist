import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, CodeBlock, Heading, Link, List, ListItem, SectionMessage, Stack, Text } from '@forge/react';
import type { DemoResult } from '../demo/seed';
import type { Setup } from '../shared/result';
import { IssueLink, call } from './shared';

const Step = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Stack space="space.100">
    <Heading size="small">{title}</Heading>
    {children}
  </Stack>
);

const App = () => {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [demo, setDemo] = useState<DemoResult | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

  useEffect(() => {
    call<Setup>('getSetup')
      .then(setSetup)
      .catch((e: Error) => setError(e.message));
  }, []);

  const loadDemo = async () => {
    setLoading(true);
    setDemoError(null);
    try {
      setDemo(await call<DemoResult>('loadDemoData'));
    } catch (e) {
      setDemoError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const url = setup?.mcpUrl ?? 'https://mcp.atlassian.com/forge/...';
  const site = setup?.siteUrl ? new URL(setup.siteUrl).host : 'your site';
  const prompt = demo?.storyKey
    ? `Implement ${demo.storyKey}. First call ContextBridge get-work-context for ${demo.storyKey}. When you are done, run check-implementation with your git diff and fix what it reports.`
    : '';

  return (
    <Stack space="space.300">
      <Text>
        ContextBridge gives AI coding agents the business context behind the code they change: a work item's acceptance criteria, the
        decisions recorded on it and its linked items, and the conflicts between them. It also checks a plan or a diff against them.
      </Text>
      {error && (
        <SectionMessage appearance="error" title="Could not read the app's setup">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      <Step title="1. Turn on the tools (a site admin does this once)">
        <List type="ordered">
          <ListItem>
            <Text>
              Open <Link href="https://admin.atlassian.com" openNewTab>admin.atlassian.com</Link> and go to Apps, then Sites, then {site}, then
              Connected apps.
            </Text>
          </ListItem>
          <ListItem>
            <Text>Search for contextbridge and select View app details.</Text>
          </ListItem>
          <ListItem>
            <Text>
              Scroll to Tools at the bottom. Next to "Expose tools to MCP-compatible apps", select Enable tools, then Enable. If the page has a
              Tools tab instead, turn on all three tools there.
            </Text>
          </ListItem>
        </List>
      </Step>

      <Step title="2. Connect Claude Code">
        <Text>Run this in a terminal:</Text>
        <CodeBlock language="bash" text={`claude mcp add --transport http contextbridge ${url}`} shouldWrapLongLines />
        <Text>
          Then run claude mcp login contextbridge, or start Claude Code, type /mcp, select contextbridge and choose Authenticate. In the
          browser, sign in, choose {site} and approve. Any MCP client that supports remote servers with OAuth can use the same URL.
        </Text>
      </Step>

      <Step title="3. Try it with demo data">
        <Text>
          Creates five linked work items in this space: an epic, a sign-in lockout story, a spike, a bug and a blocking task. The story's
          own text is out of date in two places; the decisions that changed it are in its comments.
        </Text>
        <Button appearance="primary" onClick={loadDemo} isDisabled={loading}>
          {loading ? 'Creating work items...' : 'Load demo data'}
        </Button>
        {demoError && (
          <SectionMessage appearance="error" title="Could not load the demo data">
            <Text>{demoError}</Text>
          </SectionMessage>
        )}
        {demo?.storyKey && (
          <SectionMessage appearance={demo.warnings.length ? 'warning' : 'success'} title={demo.alreadyLoaded ? 'The demo data is already here' : 'Demo data loaded'}>
            <Text>
              The story is <IssueLink issueKey={demo.storyKey} />. Open it to see the ContextBridge panel, or give Claude Code this task:
            </Text>
            <CodeBlock language="text" text={prompt} shouldWrapLongLines />
            {demo.warnings.map((w) => (
              <Text key={w}>{w}</Text>
            ))}
          </SectionMessage>
        )}
      </Step>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
