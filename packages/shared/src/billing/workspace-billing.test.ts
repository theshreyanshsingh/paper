import { describe, expect, it } from 'vitest';
import { parseBillingIntervalParam, workspaceBillingSettingsPath } from './workspace-billing';

describe('billing links', () => {
  it('reads the pricing page interval in either spelling', () => {
    expect(parseBillingIntervalParam('yearly')).toBe('year');
    expect(parseBillingIntervalParam('year')).toBe('year');
    expect(parseBillingIntervalParam('Monthly')).toBe('month');
    expect(parseBillingIntervalParam('weekly')).toBeUndefined();
    expect(parseBillingIntervalParam(['yearly'])).toBeUndefined();
    expect(parseBillingIntervalParam(undefined)).toBeUndefined();
  });

  it('adds the chosen plan to the settings path only when given', () => {
    expect(workspaceBillingSettingsPath('ws 1')).toBe('/w/ws%201/settings?section=billing');
    expect(workspaceBillingSettingsPath('ws1', 'year')).toBe('/w/ws1/settings?section=billing&plan=year');
  });
});
