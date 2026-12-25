import React, { useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  CheckCircle2,
  Circle,
  Copy,
  CreditCard,
  Download,
  FileText,
  KeyRound,
  Loader2,
  Monitor,
  RefreshCw,
  Rocket,
  ShieldCheck,
  X,
} from 'lucide-react';
import { calculateAgencyRoiSavings } from '../../lib/publishHub';
import { getFirebaseIdToken } from '../../lib/auth';

export interface LaunchPlansRoiModalProps {
  open: boolean;
  initialTab?: 'plans' | 'roi' | 'launch' | 'downloads';
  onClose: () => void;
}

interface DocIndexEntry {
  id: string;
  fileName: string;
  title: string;
  category: 'Product & Business' | 'Technical & Guides' | 'Prompts';
  available: boolean;
  sizeBytes: number;
}

interface BillingStatusResponse {
  stripeConfigured: boolean;
  persistence: {
    backend: 'firestore-rest' | 'local-json';
    projectId: string | null;
    databaseId: string;
    configured: boolean;
  };
  licensePublicKeyFingerprint: string;
  entitlement: {
    plan: 'free' | 'pro' | 'agency';
    billingCycle: 'monthly' | 'annual';
    seats: number;
    status: string;
    expiresAt: number;
    hasLicenseKey: boolean;
  };
}

interface DesktopUpdateStatus {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string | null;
  assetName: string | null;
  notes: string;
  error?: string;
}

const CHECKLIST_ITEMS = [
  {
    id: 'picker-mode',
    done: true,
    title: 'Non-Sensitive Instant Picker Mode (drive.file + drive.metadata.readonly)',
    detail: 'Enables unlimited users without waiting on restricted-scope CASA review.',
  },
  {
    id: 'auth-guard',
    done: true,
    title: 'Server-Side Firebase ID Token Verification & Pluggable Firestore Persistence',
    detail: 'Every Gemini AI, review, and billing endpoint binds to verified identity with Firestore REST scaling support.',
  },
  {
    id: 'seo-schema',
    done: true,
    title: 'OpenGraph Social Cards, Twitter Metadata & Schema.org WebApplication JSON-LD',
    detail: 'Ready for rich search snippets, Product Hunt, and Workspace Marketplace links.',
  },
  {
    id: 'billing-engine',
    done: true,
    title: 'Stripe Checkout, Webhook Verification & Offline Ed25519 Desktop License Keys',
    detail: 'Add STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, and STRIPE_PRICE_* IDs in Settings > Secrets to activate live billing.',
  },
  {
    id: 'oauth-consent',
    done: false,
    title: 'Submit Google Cloud OAuth Consent Screen & Windows/Apple Code-Signing Certs',
    detail: 'External compliance step: attach custom domain, privacy policy URL, and signing secrets in GitHub Actions.',
  },
];

export const LaunchPlansRoiModal: React.FC<LaunchPlansRoiModalProps> = ({
  open,
  initialTab = 'plans',
  onClose,
}) => {
  const [tab, setTab] = useState<'plans' | 'roi' | 'launch' | 'downloads'>(initialTab);
  const [annualBilling, setAnnualBilling] = useState(true);
  const [selectedPlan, setSelectedPlan] = useState<'free' | 'pro' | 'agency'>('pro');
  const [agencySeats, setAgencySeats] = useState(4);

  // Billing & Offline License Key state
  const [billingStatus, setBillingStatus] = useState<BillingStatusResponse | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [billingNotice, setBillingNotice] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [licenseInput, setLicenseInput] = useState('');
  const [verifyingLicense, setVerifyingLicense] = useState(false);
  const [issuingPreviewKey, setIssuingPreviewKey] = useState(false);
  const [verifiedLicenseInfo, setVerifiedLicenseInfo] = useState<{
    plan: string;
    email: string;
    seats: number;
    expiresAt: number;
    preview?: boolean;
  } | null>(null);

  // Portable artifacts & Docs Center state
  const [portableStatus, setPortableStatus] = useState<{
    loading: boolean;
    available: boolean;
    fileName: string;
    sizeBytes: number;
    completeBundle: { available: boolean; fileName: string; sizeBytes: number };
    docsSourceZip: { available: boolean; fileName: string; sizeBytes: number };
  }>({
    loading: false,
    available: false,
    fileName: 'DriveCut-Studio-Portable.exe',
    sizeBytes: 0,
    completeBundle: {
      available: false,
      fileName: 'DriveCut-Studio-Windows-Portable-Bundle.zip',
      sizeBytes: 0,
    },
    docsSourceZip: {
      available: false,
      fileName: 'DriveCut-Studio-Docs-and-Source.zip',
      sizeBytes: 0,
    },
  });
  const [docsIndex, setDocsIndex] = useState<DocIndexEntry[]>([]);
  const [previewDoc, setPreviewDoc] = useState<{ title: string; fileName: string; content: string } | null>(null);
  const [loadingDocId, setLoadingDocId] = useState<string | null>(null);

  // Desktop Auto-Updater state (when running in Electron)
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<DesktopUpdateStatus | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setPortableStatus((prev) => ({ ...prev, loading: true }));

    fetch('/api/downloads/windows-portable/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || typeof data !== 'object') return;
        const cb = data.completeBundle && typeof data.completeBundle === 'object' ? data.completeBundle : null;
        const ds = data.docsSourceZip && typeof data.docsSourceZip === 'object' ? data.docsSourceZip : null;
        setPortableStatus({
          loading: false,
          available: Boolean(data.available),
          fileName:
            typeof data.fileName === 'string' && data.fileName
              ? data.fileName
              : 'DriveCut-Studio-Portable.exe',
          sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : 0,
          completeBundle: {
            available: Boolean(cb?.available),
            fileName:
              typeof cb?.fileName === 'string' && cb.fileName
                ? cb.fileName
                : 'DriveCut-Studio-Windows-Portable-Bundle.zip',
            sizeBytes: typeof cb?.sizeBytes === 'number' ? cb.sizeBytes : 0,
          },
          docsSourceZip: {
            available: Boolean(ds?.available),
            fileName:
              typeof ds?.fileName === 'string' && ds.fileName
                ? ds.fileName
                : 'DriveCut-Studio-Docs-and-Source.zip',
            sizeBytes: typeof ds?.sizeBytes === 'number' ? ds.sizeBytes : 0,
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setPortableStatus((prev) => ({ ...prev, loading: false, available: false }));
        }
      });

    fetch('/api/downloads/docs-index')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.docs)) {
          setDocsIndex(data.docs as DocIndexEntry[]);
        }
      })
      .catch(() => {});

    getFirebaseIdToken()
      .then((token) =>
        fetch('/api/billing/status', {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        })
      )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data === 'object') {
          setBillingStatus(data as BillingStatusResponse);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [open]);

  // ROI Calculator state
  const [teamSeats, setTeamSeats] = useState(6);
  const [competitorSeatPrice, setCompetitorSeatPrice] = useState(24);
  const [redundantStorage, setRedundantStorage] = useState(40);

  const roi = useMemo(
    () =>
      calculateAgencyRoiSavings({
        teamSeats,
        competitorPricePerSeatMonthly: competitorSeatPrice,
        redundantCloudStorageMonthly: redundantStorage,
      }),
    [teamSeats, competitorSeatPrice, redundantStorage]
  );

  const startStripeCheckout = async (plan: 'pro' | 'agency') => {
    setCheckoutBusy(true);
    setBillingNotice(null);
    try {
      const token = await getFirebaseIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          plan,
          billingCycle: annualBilling ? 'annual' : 'monthly',
          seats: plan === 'agency' ? agencySeats : 1,
        }),
      });
      const data = (await res.json()) as { checkoutUrl?: string; error?: string };
      if (!res.ok || !data.checkoutUrl) {
        setBillingNotice({
          type: 'info',
          text: data.error || 'Configure Stripe secrets in Settings > Secrets to launch live checkout.',
        });
        return;
      }
      window.location.assign(data.checkoutUrl);
    } catch (err) {
      setBillingNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to reach billing endpoint.',
      });
    } finally {
      setCheckoutBusy(false);
    }
  };

  const issuePreviewLicenseKey = async () => {
    setIssuingPreviewKey(true);
    setBillingNotice(null);
    try {
      const token = await getFirebaseIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/billing/license/issue-preview', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          plan: selectedPlan === 'agency' ? 'agency' : 'pro',
          seats: selectedPlan === 'agency' ? agencySeats : 1,
        }),
      });
      const data = (await res.json()) as { licenseKey?: string; error?: string };
      if (!res.ok || !data.licenseKey) {
        throw new Error(data.error || 'Could not issue evaluation license key.');
      }
      setLicenseInput(data.licenseKey);
      setBillingNotice({
        type: 'success',
        text: 'Generated signed Ed25519 14-day offline evaluation key. Click Verify Key to validate it.',
      });
    } catch (err) {
      setBillingNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Key generation failed.',
      });
    } finally {
      setIssuingPreviewKey(false);
    }
  };

  const verifyLicenseKey = async () => {
    if (!licenseInput.trim()) return;
    setVerifyingLicense(true);
    setBillingNotice(null);
    try {
      const res = await fetch('/api/billing/license/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey: licenseInput.trim() }),
      });
      const data = (await res.json()) as {
        valid?: boolean;
        reason?: string;
        payload?: { plan: string; email: string; seats: number; expiresAt: number; preview?: boolean };
      };
      if (!res.ok || !data.valid || !data.payload) {
        setVerifiedLicenseInfo(null);
        setBillingNotice({
          type: 'error',
          text: data.reason || 'License key signature is invalid.',
        });
        return;
      }
      setVerifiedLicenseInfo(data.payload);
      setBillingNotice({
        type: 'success',
        text: `Verified ${data.payload.plan.toUpperCase()} desktop license (${data.payload.seats} seat${data.payload.seats > 1 ? 's' : ''}) valid until ${new Date(data.payload.expiresAt).toLocaleDateString()}.`,
      });
    } catch (err) {
      setBillingNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'License verification failed.',
      });
    } finally {
      setVerifyingLicense(false);
    }
  };

  const openDocPreview = async (doc: DocIndexEntry) => {
    setLoadingDocId(doc.id);
    try {
      const res = await fetch(`/api/downloads/doc/${encodeURIComponent(doc.id)}`);
      if (!res.ok) throw new Error('Could not load document.');
      const text = await res.text();
      setPreviewDoc({ title: doc.title, fileName: doc.fileName, content: text });
    } catch {
      setPreviewDoc(null);
    } finally {
      setLoadingDocId(null);
    }
  };

  const checkDesktopUpdates = async () => {
    const bridge = (window as unknown as {
      drivecutDesktop?: { checkForUpdates?: () => Promise<DesktopUpdateStatus> };
    }).drivecutDesktop;
    if (!bridge?.checkForUpdates) {
      setUpdateResult({
        currentVersion: '2.4.0',
        latestVersion: '2.4.0',
        updateAvailable: false,
        releaseUrl: null,
        assetName: null,
        notes: 'You are using the live Web PWA (always up to date). Desktop auto-updates run inside the Windows, macOS, or Linux desktop app.',
      });
      return;
    }
    setUpdateChecking(true);
    try {
      const res = await bridge.checkForUpdates();
      setUpdateResult(res);
    } catch (err) {
      setUpdateResult({
        currentVersion: '2.4.0',
        latestVersion: '2.4.0',
        updateAvailable: false,
        releaseUrl: null,
        assetName: null,
        notes: '',
        error: err instanceof Error ? err.message : 'Update check failed.',
      });
    } finally {
      setUpdateChecking(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="DriveCut Studio Plans, Billing, ROI Calculator and Download Center"
      data-testid="launch-plans-roi-modal"
    >
      <div className="w-full max-w-5xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(
              [
                { id: 'plans', label: 'Plans & Billing', icon: CreditCard },
                { id: 'downloads', label: 'Downloads & Docs', icon: Download },
                { id: 'roi', label: 'ROI Calculator', icon: Calculator },
                { id: 'launch', label: 'Launch Checklist', icon: Rocket },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`launch-tab-${item.id}`}
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                    tab === item.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close plans and download center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {/* TAB 1: PLANS & BILLING */}
          {tab === 'plans' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                    Zero-Upload Video Studio Plans &amp; Desktop Licensing
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Active tier:{' '}
                    <span className="font-semibold text-slate-800 dark:text-slate-200 uppercase">
                      {verifiedLicenseInfo?.plan || billingStatus?.entitlement.plan || 'free'}
                    </span>{' '}
                    · Storage backend:{' '}
                    <span className="font-mono">
                      {billingStatus?.persistence.backend || 'local-json'}
                    </span>
                  </p>
                </div>
                <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950">
                  <button
                    type="button"
                    onClick={() => setAnnualBilling(false)}
                    className={`px-3 py-1 rounded-md text-xs font-semibold ${
                      !annualBilling
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnnualBilling(true)}
                    className={`px-3 py-1 rounded-md text-xs font-semibold ${
                      annualBilling
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    Annual (Save 25%)
                  </button>
                </div>
              </div>

              {billingNotice && (
                <div
                  className={`rounded-xl border px-4 py-3 text-xs ${
                    billingNotice.type === 'success'
                      ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                      : billingNotice.type === 'error'
                        ? 'border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/40 text-red-800 dark:text-red-200'
                        : 'border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                  }`}
                >
                  {billingNotice.text}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[
                  {
                    id: 'free' as const,
                    name: 'Creator Free',
                    price: '$0',
                    period: '/ forever',
                    summary: 'Solo YouTubers & Drive power users',
                    features: [
                      'Watermark-free 1080p local WebCodecs MP4',
                      'Instant Google Picker + Full Drive Organizer',
                      'Duplicate Cleaner & Export Log Analytics',
                      'Lossless Fast Trim + Screen/Webcam Recorder',
                    ],
                  },
                  {
                    id: 'pro' as const,
                    name: 'Studio Pro',
                    price: annualBilling ? '$6.58' : '$9',
                    period: '/ mo',
                    summary: 'Full-time creators & freelance editors',
                    features: [
                      '4K 60fps Worker + -14 LUFS AI Audio Mastering',
                      'Gemini Auto-B-Roll, Rough Cut & AI Thumbnails',
                      'Motion Graphics, Speed Ramps & Multi-Cam Cuts',
                      'Offline-Verifiable Desktop License Key (Win/Mac/Linux)',
                    ],
                  },
                  {
                    id: 'agency' as const,
                    name: 'Agency Team',
                    price: annualBilling ? '$16' : '$19',
                    period: '/ seat / mo',
                    summary: 'Marketing teams & creative agencies',
                    features: [
                      'Unlimited Free External Client Review Links',
                      'Real-Time Multi-User Timeline Collaboration Rooms',
                      'Cloud-Synced Team Brand Kits & .cube 3D LUT Packs',
                      'Multi-Drive Recurring Sync & Frame.io / Social Publishing',
                    ],
                  },
                ].map((tier) => {
                  const chosen = selectedPlan === tier.id;
                  return (
                    <div
                      key={tier.id}
                      onClick={() => setSelectedPlan(tier.id)}
                      className={`cursor-pointer rounded-2xl border p-5 flex flex-col justify-between transition-all ${
                        chosen
                          ? 'border-blue-600 ring-2 ring-blue-600/15 bg-blue-50/40 dark:bg-blue-950/30'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <div>
                        <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {tier.name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {tier.summary}
                        </p>
                        <div className="mt-4 flex items-baseline gap-1">
                          <span className="text-3xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
                            {tier.price}
                          </span>
                          <span className="text-xs text-slate-500">{tier.period}</span>
                        </div>
                        <ul className="mt-4 space-y-2 text-xs text-slate-700 dark:text-slate-300">
                          {tier.features.map((feat) => (
                            <li key={feat} className="flex items-start gap-2">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      {tier.id === 'free' ? (
                        <button
                          type="button"
                          data-testid="select-plan-free"
                          className="mt-5 w-full py-2 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                        >
                          Active Free Tier
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid={`select-plan-${tier.id}`}
                          disabled={checkoutBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedPlan(tier.id);
                            void startStripeCheckout(tier.id);
                          }}
                          className={`mt-5 w-full py-2 rounded-lg text-xs font-semibold transition-colors ${
                            chosen
                              ? 'bg-blue-600 hover:bg-blue-700 text-white'
                              : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {checkoutBusy && chosen
                            ? 'Connecting Stripe...'
                            : billingStatus?.stripeConfigured
                              ? `Checkout ${tier.name}`
                              : `Upgrade to ${tier.name}`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Offline-Verifiable Ed25519 Desktop License Key Box */}
              <div
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3"
                data-testid="desktop-license-box"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-blue-600" />
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      Offline-Verifiable Desktop License Key (Ed25519)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedPlan === 'agency' && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                        Seats
                        <input
                          type="number"
                          min={1}
                          max={25}
                          value={agencySeats}
                          onChange={(e) => setAgencySeats(Math.max(1, Math.min(25, Number(e.target.value) || 1)))}
                          className="w-14 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-xs font-mono tabular-nums"
                        />
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => void issuePreviewLicenseKey()}
                      disabled={issuingPreviewKey}
                      data-testid="issue-preview-license-btn"
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                    >
                      {issuingPreviewKey ? 'Signing...' : 'Generate 14-Day Evaluation Key'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={licenseInput}
                    onChange={(e) => setLicenseInput(e.target.value)}
                    placeholder="Paste DCUT-V1... offline desktop license key"
                    data-testid="license-key-input"
                    className="flex-1 min-w-[220px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => void verifyLicenseKey()}
                    disabled={verifyingLicense || !licenseInput.trim()}
                    data-testid="verify-license-btn"
                    className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
                  >
                    {verifyingLicense ? 'Verifying...' : 'Verify Key'}
                  </button>
                </div>
                {billingStatus?.licensePublicKeyFingerprint && (
                  <p className="text-[11px] text-slate-500 font-mono">
                    Signing Key Fingerprint: {billingStatus.licensePublicKeyFingerprint} · Verifies offline inside Windows Portable, macOS &amp; Linux builds.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: IN-APP DOWNLOAD CENTER & DOCS */}
          {tab === 'downloads' && (
            <div className="space-y-5" data-testid="downloads-docs-center">
              {/* Desktop Release Bundles */}
              <div
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-4 flex flex-wrap items-center justify-between gap-4"
                data-testid="windows-portable-download-card"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                    <Monitor className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      DriveCut Studio v2.4.0 — Desktop &amp; Release Bundles
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Zero-install Windows Portable executable plus complete documentation &amp; source archives with SHA-256 checksums.
                    </p>
                  </div>
                </div>
                <div className="shrink-0 flex flex-wrap items-center gap-2">
                  {portableStatus.available ? (
                    <a
                      href="/api/downloads/windows-portable"
                      download={portableStatus.fileName}
                      data-testid="download-windows-portable-btn"
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        Windows Portable (.exe)
                        {portableStatus.sizeBytes > 0
                          ? ` · ${(portableStatus.sizeBytes / (1024 * 1024)).toFixed(0)} MB`
                          : ''}
                      </span>
                    </a>
                  ) : (
                    <span className="text-[11px] font-mono px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500">
                      {portableStatus.loading ? 'Checking build...' : 'Run: npm run electron:build:win'}
                    </span>
                  )}

                  {portableStatus.completeBundle.available && (
                    <a
                      href="/api/downloads/complete-bundle"
                      download={portableStatus.completeBundle.fileName}
                      data-testid="download-complete-bundle-btn"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 text-xs font-semibold transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        EXE + Docs (.zip)
                        {portableStatus.completeBundle.sizeBytes > 0
                          ? ` · ${(portableStatus.completeBundle.sizeBytes / (1024 * 1024)).toFixed(0)} MB`
                          : ''}
                      </span>
                    </a>
                  )}

                  {portableStatus.docsSourceZip.available && (
                    <a
                      href="/api/downloads/docs-source-zip"
                      download={portableStatus.docsSourceZip.fileName}
                      data-testid="download-docs-source-zip-btn"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        Docs &amp; Source (.zip)
                        {portableStatus.docsSourceZip.sizeBytes > 0
                          ? ` · ${(portableStatus.docsSourceZip.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                          : ''}
                      </span>
                    </a>
                  )}
                </div>
              </div>

              {/* Desktop Auto-Updater Check */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Desktop Auto-Updater (Windows / macOS / Linux)
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    {updateResult
                      ? updateResult.error ||
                        (updateResult.updateAvailable
                          ? `Version ${updateResult.latestVersion} available (${updateResult.assetName || 'release ready'}).`
                          : updateResult.notes || `Up to date on v${updateResult.currentVersion}.`)
                      : 'Verify latest signed release and SHA-256 manifest.'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void checkDesktopUpdates()}
                  disabled={updateChecking}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {updateChecking ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  Check for Updates
                </button>
              </div>

              {/* Individual Docs Library */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Documentation Library ({docsIndex.length} Guides)
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {docsIndex.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3 bg-white dark:bg-slate-950/40"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span className="truncate">{doc.title}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                          {doc.fileName} · {(doc.sizeBytes / 1024).toFixed(1)} KB · {doc.category}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void openDocPreview(doc)}
                          disabled={!doc.available || loadingDocId === doc.id}
                          className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          {loadingDocId === doc.id ? '...' : 'View'}
                        </button>
                        <a
                          href={`/api/downloads/doc/${encodeURIComponent(doc.id)}?download=1`}
                          download={doc.fileName}
                          className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold"
                        >
                          Save
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {previewDoc && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-2 border-b border-slate-200 dark:border-slate-800">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {previewDoc.title} ({previewDoc.fileName})
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard?.writeText(previewDoc.content)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-semibold"
                      >
                        <Copy className="w-3 h-3" />
                        Copy Markdown
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewDoc(null)}
                        className="p-1 text-slate-400 hover:text-slate-600"
                        aria-label="Close document preview"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <pre className="p-4 text-[11px] font-mono text-slate-700 dark:text-slate-300 max-h-64 overflow-y-auto whitespace-pre-wrap">
                    {previewDoc.content}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: ROI CALCULATOR */}
          {tab === 'roi' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              <div className="md:col-span-6 space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 bg-slate-50/60 dark:bg-slate-950/40">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Your Current Video Stack
                </h3>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">Editors &amp; Producers</span>
                    <span className="font-mono font-semibold tabular-nums" data-testid="roi-seats-value">
                      {teamSeats} seats
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={50}
                    value={teamSeats}
                    onChange={(e) => setTeamSeats(Number(e.target.value))}
                    data-testid="roi-seats-slider"
                    className="w-full accent-blue-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">
                      Current Tool Cost (Frame.io / Kapwing / Descript)
                    </span>
                    <span className="font-mono font-semibold tabular-nums">${competitorSeatPrice}/seat/mo</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={50}
                    step={2}
                    value={competitorSeatPrice}
                    onChange={(e) => setCompetitorSeatPrice(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">
                      Redundant Media Cloud Storage Overages
                    </span>
                    <span className="font-mono font-semibold tabular-nums">${redundantStorage}/mo</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={300}
                    step={10}
                    value={redundantStorage}
                    onChange={(e) => setRedundantStorage(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>
              </div>

              <div
                className="md:col-span-6 rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/30 p-6 space-y-4"
                data-testid="roi-summary-card"
              >
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  Estimated Annual Savings
                </p>
                <div className="flex items-baseline gap-2">
                  <span
                    className="text-4xl font-bold text-slate-900 dark:text-white tabular-nums"
                    data-testid="roi-annual-savings"
                  >
                    ${roi.annualSavings.toLocaleString()}
                  </span>
                  <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                    / year ({roi.savingsPercent}% less)
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-emerald-200/80 dark:border-emerald-900">
                  <div className="rounded-xl bg-white dark:bg-slate-900 p-3 border border-slate-200 dark:border-slate-800">
                    <p className="text-[11px] text-slate-500">Current Stack / yr</p>
                    <p className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                      ${roi.competitorAnnualCost.toLocaleString()}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white dark:bg-slate-900 p-3 border border-slate-200 dark:border-slate-800">
                    <p className="text-[11px] text-slate-500">DriveCut Studio / yr</p>
                    <p className="text-base font-bold text-blue-600 dark:text-blue-400 mt-0.5 tabular-nums">
                      ${roi.drivecutAnnualCost.toLocaleString()}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  DriveCut Studio runs directly on your existing Google Workspace storage with unlimited free client reviewers and zero local-GPU render credits.
                </p>
              </div>
            </div>
          )}

          {/* TAB 4: LAUNCH CHECKLIST */}
          {tab === 'launch' && (
            <div className="space-y-3" data-testid="oauth-launch-checklist">
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>
                  Production OAuth, billing, cloud persistence, and desktop release readiness status:
                </span>
              </div>
              {CHECKLIST_ITEMS.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-white dark:bg-slate-950/40"
                >
                  {item.done ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {item.title}
                      </p>
                      <span
                        className={`text-[11px] font-semibold ${
                          item.done
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {item.done ? 'Implemented' : 'External Console Action'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {item.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default LaunchPlansRoiModal;
