/**
 * Chase Rings Pro: whether the paywall is on, whether you're Pro, and the Stripe checkout and billing portal.
 * Stripe is the record; the server checks it by your signed-in email.
 */
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiGet, apiPost } from '../lib/api';
import { useAccount } from './AccountContext';
import { useRoster } from './RosterContext';

export interface BillingConfig {
  enabled: boolean;
  paywall_on: boolean;
  paywall_start: string | null;
  prices: { yearly: number; monthly: number; founder: number };
  founder_open: boolean;
  founder_until: string;
}
export interface ProStatus {
  pro: boolean;
  source: 'subscription' | 'comp' | null;
  plan: 'yearly' | 'monthly' | null;
  status: string | null;
  renews_at: string | null;
  cancel_at_period_end: boolean;
  has_customer: boolean;
}

/** Views that need Pro once the paywall is on (option A, decided 20 Dec 2026). */
export const PRO_VIEWS: Record<string, string> = {
  plan: 'Plan',
  optimization: 'Moves',
  rebuild: 'Rebuild',
  playoffs: 'Playoff run',
  lineupreport: 'Report card',
  portfolio: 'Portfolio',
  records: 'League history',
  draft: 'Draft',
  ideas: 'Trade ideas',
  gaps: 'Value gaps',
  mytrades: 'My trades',
};

interface ProCtx {
  config: BillingConfig | null;
  status: ProStatus | null;
  isPro: boolean;
  /** True when this view is behind the paywall for you right now (never for the sample league). */
  locked: (view: string) => boolean;
  refresh: (fresh?: boolean) => Promise<void>;
  checkout: (plan: 'yearly' | 'monthly') => Promise<void>;
  openPortal: () => Promise<void>;
}
const Ctx = createContext<ProCtx | null>(null);

export const ProProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { email } = useAccount();
  const { isSample } = useRoster();
  const [config, setConfig] = useState<BillingConfig | null>(null);
  const [status, setStatus] = useState<ProStatus | null>(null);

  useEffect(() => {
    fetch('/api/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => setConfig(c?.billing ?? null))
      .catch(() => setConfig(null));
  }, []);

  const refresh = useCallback(
    async (fresh = false) => {
      if (!email) {
        setStatus(null);
        return;
      }
      try {
        setStatus(await apiGet<ProStatus>(`/api/billing/status${fresh ? '?fresh=1' : ''}`));
      } catch {
        setStatus(null);
      }
    },
    [email]
  );
  useEffect(() => {
    // Back from Stripe: read the new status straight from Stripe, not the short cache.
    let fresh = false;
    try {
      fresh = new URL(window.location.href).searchParams.has('billing');
    } catch {
      // ignore
    }
    refresh(fresh);
  }, [refresh]);

  const isPro = !!status?.pro;
  const locked = useCallback(
    (view: string) => !!config?.paywall_on && !isPro && !isSample && view in PRO_VIEWS,
    [config?.paywall_on, isPro, isSample]
  );

  const checkout = useCallback(async (plan: 'yearly' | 'monthly') => {
    const r = await apiPost<{ url?: string; already?: boolean }>('/api/billing/checkout', { plan });
    if (r.already) {
      await refresh(true);
      return;
    }
    if (r.url) window.location.assign(r.url);
  }, [refresh]);

  const openPortal = useCallback(async () => {
    const r = await apiPost<{ url: string }>('/api/billing/portal', {});
    window.location.assign(r.url);
  }, []);

  return <Ctx.Provider value={{ config, status, isPro, locked, refresh, checkout, openPortal }}>{children}</Ctx.Provider>;
};

export function usePro(): ProCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePro outside ProProvider');
  return c;
}
