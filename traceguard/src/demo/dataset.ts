import { contentHash } from '../engine/fromJira';
import type { Role, SafetyClass, TestResult } from '../engine/types';

/**
 * Fictional demo release: a continuous glucose monitor (CGM) companion app.
 * It deliberately mixes complete traces with realistic gaps so every TraceGuard rule shows up.
 */

export { DEMO_VERSION } from '../shared/constants';

export interface DemoItem {
  id: string;
  role: Role;
  summary: string;
  description: string;
  safetyClass?: SafetyClass;
  testResult?: TestResult;
  /** 'stale' = approved against an older text (staleApprovedText), so the hash no longer matches. */
  approval?: 'approved' | 'stale';
  staleApprovedText?: string;
  /** Ids of items this one links to (each link is created once). */
  links?: string[];
}

export const DEMO_ITEMS: DemoItem[] = [
  // ---- Requirements ----
  {
    id: 'R1', role: 'requirement', safetyClass: 'C', approval: 'approved',
    summary: 'Display the current glucose reading within 5 seconds of sensor transmission',
    description: 'The app shall display each new sensor glucose value on the home screen no later than 5 seconds after it is received over Bluetooth.',
    links: ['T1', 'RC1'],
  },
  {
    id: 'R2', role: 'requirement', safetyClass: 'C', approval: 'approved',
    summary: 'Trigger an urgent low alert when glucose falls below 55 mg/dL',
    description: 'When a reading is below 55 mg/dL the app shall raise an audible and visual urgent low alert that cannot be disabled by the user.',
    links: ['T2', 'T3', 'RC2'],
  },
  {
    id: 'R3', role: 'requirement', safetyClass: 'C', approval: 'approved',
    summary: 'Escalate an unacknowledged urgent low alert to the emergency contact after 15 minutes',
    description: 'If an urgent low alert is not acknowledged within 15 minutes the app shall notify the configured emergency contact.',
    links: ['RC3'],
  },
  {
    id: 'R4', role: 'requirement', safetyClass: 'B', approval: 'approved',
    summary: 'Encrypt stored glucose data with AES-256',
    description: 'All glucose readings stored on the device shall be encrypted at rest using AES-256.',
    links: ['T4', 'RC4'],
  },
  {
    id: 'R5', role: 'requirement', safetyClass: 'C', approval: 'approved',
    summary: 'Notify the user within 20 minutes of sensor signal loss',
    description: 'If no sensor reading is received for 20 minutes the app shall notify the user that glucose monitoring is interrupted.',
    links: ['T5'],
  },
  {
    id: 'R6', role: 'requirement', safetyClass: 'B', approval: 'approved',
    summary: 'Show a glucose trend arrow based on the last 15 minutes of readings',
    description: 'The home screen shall show a trend arrow (rising fast, rising, steady, falling, falling fast) computed from the last 15 minutes of readings.',
    links: ['T6', 'RC1'],
  },
  {
    id: 'R7', role: 'requirement', safetyClass: 'A', approval: 'approved',
    summary: 'Export a 90-day glucose report as PDF',
    description: 'Users shall be able to export a PDF report of the last 90 days of glucose readings to share with their clinician.',
    links: ['T7'],
  },
  {
    id: 'R8', role: 'requirement', safetyClass: 'C', approval: 'stale',
    summary: 'Reject calibration values outside 40-400 mg/dL',
    description: 'The app shall reject fingerstick calibration entries below 40 mg/dL or above 400 mg/dL and ask the user to re-measure. Rejected entries shall be logged.',
    staleApprovedText: 'The app shall reject fingerstick calibration entries below 40 mg/dL or above 400 mg/dL.',
    links: ['T8', 'RC5'],
  },
  {
    id: 'R9', role: 'requirement', safetyClass: 'B',
    summary: 'Sync readings to the cloud within 5 minutes when online',
    description: 'When a network connection is available, new readings shall be uploaded to the cloud service within 5 minutes.',
    links: ['T9', 'RC4'],
  },
  {
    id: 'R10', role: 'requirement', approval: 'approved',
    summary: 'Show a configurable high glucose alert (default 250 mg/dL)',
    description: 'Users shall be able to set a high glucose alert threshold between 120 and 400 mg/dL, defaulting to 250 mg/dL.',
    links: ['T10', 'RC2'],
  },
  {
    id: 'R11', role: 'requirement', safetyClass: 'A', approval: 'approved',
    summary: 'Support system font scaling up to 200%',
    description: 'All screens shall remain usable when the operating system font size is set up to 200%.',
    links: ['T11'],
  },
  {
    id: 'R12', role: 'requirement', safetyClass: 'A', approval: 'approved',
    summary: 'Allow sign-in with biometric authentication',
    description: 'Users shall be able to unlock the app with the device biometric authentication (fingerprint or face).',
    links: ['T12'],
  },

  // ---- Risk control measures ----
  {
    id: 'RC1', role: 'risk_control',
    summary: 'Independent range check on every displayed glucose value',
    description: 'Hazard: an incorrect glucose value is displayed and the user takes the wrong treatment. Control: values outside 40-400 mg/dL are shown as "LO"/"HI" and never as a number.',
    links: ['T1'],
  },
  {
    id: 'RC2', role: 'risk_control',
    summary: 'Critical alerts override the device silent and do-not-disturb modes',
    description: 'Hazard: a hypoglycaemia alert is missed because the phone is muted. Control: urgent alerts use the critical alert channel, which plays sound in silent mode.',
    links: ['T3'],
  },
  {
    id: 'RC3', role: 'risk_control',
    summary: 'SMS fallback when the emergency contact push notification fails',
    description: 'Hazard: the emergency contact never receives the escalation. Control: if the push notification is not delivered within 60 seconds, send an SMS.',
  },
  {
    id: 'RC4', role: 'risk_control',
    summary: 'Encrypted storage and TLS 1.3 for all health data',
    description: 'Hazard: personal health data is disclosed. Control: AES-256 at rest and TLS 1.3 in transit.',
    links: ['T4'],
  },
  {
    id: 'RC5', role: 'risk_control',
    summary: 'Input bounds enforcement on calibration values',
    description: 'Hazard: an erroneous calibration skews all later readings. Control: out-of-range calibration values are rejected.',
    links: ['T8'],
  },

  // ---- Verification tests ----
  { id: 'T1', role: 'test', testResult: 'passed', summary: 'Verify reading latency under 5 s across 500 sensor transmissions', description: 'Automated test on the reference phones. Max observed latency: 2.1 s.' },
  { id: 'T2', role: 'test', testResult: 'passed', summary: 'Verify urgent low alert fires at 54 mg/dL', description: 'Simulated sensor feed crossing the 55 mg/dL threshold.' },
  { id: 'T3', role: 'test', testResult: 'failed', summary: 'Verify urgent low alert sounds with the phone in silent mode', description: 'FAILED on Android 15: alert vibrated but did not play sound with do-not-disturb on.' },
  { id: 'T4', role: 'test', testResult: 'passed', summary: 'Verify on-device database is encrypted with AES-256', description: 'Inspected the database file on a rooted test device; content is not readable.' },
  { id: 'T5', role: 'test', testResult: 'passed', summary: 'Verify signal-loss notification after 20 minutes without readings', description: 'Sensor disconnected in the test rig; notification shown at 20 min 4 s.' },
  { id: 'T6', role: 'test', testResult: 'not_run', summary: 'Verify trend arrow direction for the five rate-of-change bands', description: 'Planned for the 4.2.0 verification cycle.' },
  { id: 'T7', role: 'test', testResult: 'passed', summary: 'Verify 90-day PDF export content and formatting', description: 'Compared exported PDF with the source readings.' },
  { id: 'T8', role: 'test', testResult: 'passed', summary: 'Verify calibration entries of 39 and 401 mg/dL are rejected', description: 'Boundary value test.' },
  { id: 'T9', role: 'test', testResult: 'passed', summary: 'Verify cloud sync completes within 5 minutes on LTE and Wi-Fi', description: 'Network-conditioned test run.' },
  { id: 'T10', role: 'test', testResult: 'passed', summary: 'Verify high alert threshold can be set between 120 and 400 mg/dL', description: 'Boundary value test.' },
  { id: 'T11', role: 'test', testResult: 'passed', summary: 'Verify every screen at 200% font size', description: 'Manual accessibility review.' },
  { id: 'T12', role: 'test', testResult: 'passed', summary: 'Verify biometric unlock and fallback to passcode', description: 'Tested on fingerprint and face unlock devices.' },
  { id: 'T13', role: 'test', testResult: 'passed', summary: 'Verify dark mode colour contrast', description: 'Contrast ratio checked on all screens. Not yet linked to a requirement.' },
];

/** The content hash a demo approval records. A stale approval hashes the older text. */
export function demoApprovalHash(item: DemoItem): string {
  return contentHash(item.summary, item.approval === 'stale' ? item.staleApprovedText ?? '' : item.description);
}

/** All undirected links between demo items, each pair once. */
export function demoLinks(items: DemoItem[] = DEMO_ITEMS): Array<[string, string]> {
  const seen = new Set<string>();
  const pairs: Array<[string, string]> = [];
  for (const item of items) {
    for (const target of item.links ?? []) {
      const id = [item.id, target].sort().join('|');
      if (seen.has(id)) continue;
      seen.add(id);
      pairs.push([item.id, target]);
    }
  }
  return pairs;
}
