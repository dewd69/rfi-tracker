import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth.jsx';
import Banner from '../components/Banner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

const PACKAGE_CODE = 'PKG-1';

const LAYER_ORDER = ['Embankment', 'Subgrade', 'GSB', 'WMM', 'DBM', 'BC'];

const STATUS_LABELS = {
  approved: 'Approved',
  under_inspection: 'Under inspection',
  rejected: 'Rejected',
  not_started: 'Not started',
};

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const IST_DATE_TIME = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const IST_DATE_ONLY = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

function formatIstDateTime(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  return `${IST_DATE_TIME.format(d)} IST`;
}

function formatIstDate(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  return `${IST_DATE_ONLY.format(d)} IST`;
}

function formatChainage(metres) {
  const m = Math.max(0, Math.round(Number(metres) || 0));
  const km = Math.floor(m / 1000);
  const rem = m % 1000;
  return `${km}+${String(rem).padStart(3, '0')}`;
}

function formatMonthLabel(monthStr) {
  const parts = String(monthStr || '').split('-');
  if (parts.length < 2) return monthStr;
  const year = parts[0];
  const monthIdx = Number(parts[1]) - 1;
  const name = MONTH_NAMES[monthIdx] || parts[1];
  return `${name} ${year}`;
}

function DaysBehindBadge({ days }) {
  const value = Number(days) || 0;
  if (value <= 0) {
    return <span className="badge badge-approved">On track</span>;
  }
  if (value < 30) {
    return <span className="badge badge-amber">{value} days behind</span>;
  }
  return <span className="badge badge-overdue">{value} days behind</span>;
}

function nextSixMonthsIst() {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  });
  const [yStr, mStr] = formatter.format(new Date()).split('-');
  let year = Number(yStr);
  let month = Number(mStr);

  const list = [];
  for (let i = 0; i < 6; i += 1) {
    list.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return list;
}

function buildEditableGridFromPlanRows(planRows = []) {
  const byMonth = new Map();

  for (const row of planRows) {
    const ym = String(row.month || '').slice(0, 7);
    if (!ym) continue;
    if (!byMonth.has(ym)) {
      byMonth.set(ym, {});
    }
    byMonth.get(ym)[row.layerName] = String(row.plannedKm ?? '');
  }

  const sortedMonths = Array.from(byMonth.keys()).sort();
  if (sortedMonths.length === 0) {
    const defaults = nextSixMonthsIst().slice(0, 1);
    return defaults.map((ym) => ({
      month: ym,
      values: Object.fromEntries(LAYER_ORDER.map((l) => [l, ''])),
    }));
  }

  return sortedMonths.map((ym) => {
    const existing = byMonth.get(ym);
    const values = {};
    for (const layer of LAYER_ORDER) {
      values[layer] = existing[layer] !== undefined ? existing[layer] : '';
    }
    return { month: ym, values };
  });
}

export default function Dashboard() {
  const { user } = useAuth();
  const canUploadPlan = user?.role === 'pm' || user?.role === 'admin';

  const [activeTab, setActiveTab] = useState('overview');

  const [summary, setSummary] = useState(null);
  const [stripData, setStripData] = useState(null);
  const [planVsActual, setPlanVsActual] = useState(null);
  const [stuckData, setStuckData] = useState(null);
  const [savedPlans, setSavedPlans] = useState([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);

  // Strip view interactive state
  const [selectedSegment, setSelectedSegment] = useState(null);
  const [stretchRfis, setStretchRfis] = useState([]);
  const [loadingStretch, setLoadingStretch] = useState(false);
  const [stretchError, setStretchError] = useState(null);
  const [tooltip, setTooltip] = useState(null);

  // Plan vs actual selected layer
  const [selectedChartLayer, setSelectedChartLayer] = useState('Embankment');

  // Upload plan state
  const [editRows, setEditRows] = useState([]);
  const [csvText, setCsvText] = useState('');
  const [planError, setPlanError] = useState(null);
  const [savingPlan, setSavingPlan] = useState(false);

  const loadAllDashboardData = useCallback(async ({ isBackground = false } = {}) => {
    if (isBackground) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const [summaryRes, stripRes, pvaRes, stuckRes, plansRes] = await Promise.all([
        apiFetch(`/api/progress/summary?packageCode=${PACKAGE_CODE}`),
        apiFetch(`/api/progress/strip?packageCode=${PACKAGE_CODE}`),
        apiFetch(`/api/progress/plan-vs-actual?packageCode=${PACKAGE_CODE}`),
        apiFetch(`/api/progress/stuck?packageCode=${PACKAGE_CODE}`),
        apiFetch(`/api/plans?packageCode=${PACKAGE_CODE}`),
      ]);

      setSummary(summaryRes);
      setStripData(stripRes);
      setPlanVsActual(pvaRes);
      setStuckData(stuckRes);

      const rows = plansRes?.rows || [];
      setSavedPlans(rows);
      setEditRows(buildEditableGridFromPlanRows(rows));
    } catch (err) {
      setError(err.message || 'Failed to load dashboard data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAllDashboardData();
  }, [loadAllDashboardData]);

  // Strip segment click -> load stretch RFIs
  const handleSelectSegment = async (layerName, seg) => {
    if (loadingStretch) return;
    setSelectedSegment({
      layerName,
      from: seg.from,
      to: seg.to,
      fromChainage: seg.fromChainage,
      toChainage: seg.toChainage,
      status: seg.status,
    });
    setStretchError(null);
    setLoadingStretch(true);

    try {
      const params = new URLSearchParams({
        packageCode: PACKAGE_CODE,
        layerName,
        from: String(seg.from),
        to: String(seg.to),
      });
      const res = await apiFetch(`/api/progress/stretch?${params.toString()}`);
      setStretchRfis(res.rfis || []);
    } catch (err) {
      setStretchError(err.message || 'Failed to load RFIs for this stretch');
      setStretchRfis([]);
    } finally {
      setLoadingStretch(false);
    }
  };

  // Saved plan pivoted by month for display table
  const savedPlanByMonth = useMemo(() => {
    const map = new Map();
    for (const row of savedPlans) {
      const ym = String(row.month || '').slice(0, 7);
      if (!ym) continue;
      if (!map.has(ym)) {
        map.set(ym, {});
      }
      map.get(ym)[row.layerName] = Number(row.plannedKm);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, values]) => ({ month, values }));
  }, [savedPlans]);

  // Recharts data for selected layer in Plan vs Actual tab
  const selectedLayerPva = useMemo(() => {
    if (!planVsActual?.layers?.length) return null;
    return (
      planVsActual.layers.find((l) => l.layerName === selectedChartLayer) ||
      planVsActual.layers[0]
    );
  }, [planVsActual, selectedChartLayer]);

  const chartData = useMemo(() => {
    if (!selectedLayerPva) return [];
    const months = selectedLayerPva.months || planVsActual?.months || [];
    return months.map((m, idx) => ({
      monthRaw: m,
      monthLabel: formatMonthLabel(m),
      planned: selectedLayerPva.plannedCumulative?.[idx] ?? null,
      actual: selectedLayerPva.actualCumulative?.[idx] ?? null,
    }));
  }, [selectedLayerPva, planVsActual]);

  // Upload plan handlers
  const handleAddMonthRow = () => {
    setPlanError(null);
    let nextMonth;
    if (editRows.length > 0) {
      const last = editRows[editRows.length - 1].month;
      const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(last);
      if (match) {
        let y = Number(match[1]);
        let m = Number(match[2]) + 1;
        if (m > 12) {
          m = 1;
          y += 1;
        }
        nextMonth = `${y}-${String(m).padStart(2, '0')}`;
      }
    }
    if (!nextMonth) {
      nextMonth = nextSixMonthsIst()[0];
    }

    setEditRows((prev) => [
      ...prev,
      {
        month: nextMonth,
        values: Object.fromEntries(LAYER_ORDER.map((l) => [l, ''])),
      },
    ]);
  };

  const handleParseCsv = () => {
    setPlanError(null);
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      setPlanError('Paste at least one CSV line in format: layer,month,plannedKm');
      return;
    }

    const parsedEntries = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (i === 0 && /^layer\s*,\s*month\s*,\s*planned/i.test(line)) {
        continue;
      }

      const cols = line.split(',').map((c) => c.trim());
      if (cols.length !== 3) {
        setPlanError(`Line ${i + 1}: expected 3 comma-separated columns (layer,month,plannedKm)`);
        return;
      }

      const [rawLayer, rawMonth, rawKm] = cols;
      const matchedLayer = LAYER_ORDER.find(
        (l) => l.toLowerCase() === rawLayer.toLowerCase()
      );
      if (!matchedLayer) {
        setPlanError(
          `Line ${i + 1}: unknown layer "${rawLayer}". Must be one of: ${LAYER_ORDER.join(', ')}`
        );
        return;
      }

      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)) {
        setPlanError(`Line ${i + 1}: invalid month "${rawMonth}". Use YYYY-MM (e.g. 2026-12)`);
        return;
      }

      const kmVal = Number(rawKm);
      if (rawKm === '' || !Number.isFinite(kmVal) || kmVal < 0) {
        setPlanError(`Line ${i + 1}: plannedKm "${rawKm}" must be a number >= 0`);
        return;
      }

      parsedEntries.push({
        layerName: matchedLayer,
        month: rawMonth,
        plannedKm: String(kmVal),
      });
    }

    if (parsedEntries.length === 0) {
      setPlanError('No data rows found in CSV.');
      return;
    }

    setEditRows((prev) => {
      const rowMap = new Map();
      for (const row of prev) {
        rowMap.set(row.month, { ...row.values });
      }
      for (const entry of parsedEntries) {
        if (!rowMap.has(entry.month)) {
          rowMap.set(entry.month, Object.fromEntries(LAYER_ORDER.map((l) => [l, ''])));
        }
        rowMap.get(entry.month)[entry.layerName] = entry.plannedKm;
      }
      return Array.from(rowMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, values]) => ({ month, values }));
    });

    setToast(`Parsed ${parsedEntries.length} CSV cells into the editable grid.`);
  };

  const handleDownloadTemplate = () => {
    const upcomingMonths = nextSixMonthsIst();
    const lines = ['layer,month,plannedKm'];
    for (const ym of upcomingMonths) {
      for (const layer of LAYER_ORDER) {
        lines.push(`${layer},${ym},`);
      }
    }

    const blob = new Blob([`${lines.join('\n')}\n`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${PACKAGE_CODE}-monthly-plan-template.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSavePlan = async (e) => {
    e.preventDefault();
    setPlanError(null);
    setToast(null);

    const payloadRows = [];
    const seenMonths = new Set();

    for (let rIdx = 0; rIdx < editRows.length; rIdx += 1) {
      const row = editRows[rIdx];
      const ym = String(row.month || '').trim();

      const hasAnyCell = LAYER_ORDER.some(
        (layer) => String(row.values[layer] ?? '').trim() !== ''
      );
      if (!hasAnyCell) {
        continue;
      }

      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) {
        setPlanError(`Row ${rIdx + 1}: month "${ym}" must be in YYYY-MM format.`);
        return;
      }

      if (seenMonths.has(ym)) {
        setPlanError(`Duplicate month "${ym}" in editable grid. Combine into a single row.`);
        return;
      }
      seenMonths.add(ym);

      for (const layer of LAYER_ORDER) {
        const rawVal = String(row.values[layer] ?? '').trim();
        if (rawVal === '') {
          continue;
        }
        const num = Number(rawVal);
        if (!Number.isFinite(num) || num < 0) {
          setPlanError(`Invalid planned km for ${layer} in ${ym}: must be a number >= 0.`);
          return;
        }
        payloadRows.push({
          layerName: layer,
          month: ym,
          plannedKm: num,
        });
      }
    }

    if (payloadRows.length === 0) {
      setPlanError('Enter at least one planned km value before saving.');
      return;
    }

    setSavingPlan(true);
    try {
      const res = await apiFetch('/api/plans', {
        method: 'POST',
        body: {
          packageCode: PACKAGE_CODE,
          rows: payloadRows,
        },
      });
      const savedCount = res?.saved ?? payloadRows.length;
      setToast(`Saved ${savedCount} rows`);
      await loadAllDashboardData({ isBackground: true });
    } catch (err) {
      setPlanError(err.message || 'Failed to save monthly plan');
    } finally {
      setSavingPlan(false);
    }
  };

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'strip', label: 'Strip view' },
    { id: 'pva', label: 'Plan vs actual' },
    { id: 'stuck', label: 'Stuck stretches' },
    ...(canUploadPlan ? [{ id: 'upload', label: 'Upload plan' }] : []),
  ];

  // Ordered bottom-to-top for Overview
  const overviewLayers = useMemo(() => {
    if (!summary?.layers) return [];
    return [...summary.layers].sort((a, b) => a.orderIndex - b.orderIndex);
  }, [summary]);

  const embankmentSummary = overviewLayers[0] || null;

  // Ordered top-to-bottom (BC at top, Embankment at bottom) for Strip view
  const stripLayersTopDown = useMemo(() => {
    if (!stripData?.layers) return [];
    return [...stripData.layers].sort((a, b) => b.orderIndex - a.orderIndex);
  }, [stripData]);

  // Ruler ticks: small tick marks every 1 km; labels every 2 km plus always first and last
  const rulerTicks = useMemo(() => {
    if (!stripData) return [];
    const start = stripData.start ?? 0;
    const end = stripData.end ?? 20000;
    const span = end - start;
    if (span <= 0) return [];

    const ticks = [];
    for (let m = start; m <= end; m += 1000) {
      const isFirst = m === start;
      const isLast = m === end;
      const isEvenKm = (m - start) % 2000 === 0;
      const showLabel = isFirst || isLast || isEvenKm;

      ticks.push({
        metres: m,
        label: showLabel ? formatChainage(m) : '',
        pct: ((m - start) / span) * 100,
        isFirst,
        isLast,
      });
    }
    return ticks;
  }, [stripData]);

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <h1 className="page-title">Progress dashboard</h1>
            <span className="role-pill" style={{ backgroundColor: '#e0f2fe', color: '#0369a1', borderColor: '#7dd3fc' }}>
              {PACKAGE_CODE}
            </span>
          </div>
          <p className="page-subtitle">
            Layer-by-layer road progress, chainage strip map, plan vs. actual curves, and bottleneck alerts
          </p>
        </div>

        <button
          type="button"
          className="btn btn-secondary"
          disabled={loading || refreshing}
          onClick={() => loadAllDashboardData({ isBackground: true })}
        >
          {refreshing ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {toast && (
        <Banner
          type="success"
          message={toast}
          onDismiss={() => setToast(null)}
        />
      )}

      {error && (
        <div className="banner banner-error" role="alert">
          <div className="banner-content">
            <p className="banner-title">Failed to load dashboard data</p>
            <p className="banner-message">{error}</p>
          </div>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={loading || refreshing}
            onClick={() => loadAllDashboardData()}
          >
            Retry
          </button>
        </div>
      )}

      <div className="tab-bar" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`tab-btn ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="card empty-state">Loading dashboard metrics...</div>
      ) : (
        <>
          {/* ===============================================================
              TAB 1: OVERVIEW
             =============================================================== */}
          {activeTab === 'overview' && (
            <div>
              {overviewLayers.length === 0 ? (
                <div className="card empty-state">No progress summary available for {PACKAGE_CODE}.</div>
              ) : (
                <>
                  <div className="headline-banner">
                    <div>
                      <p className="headline-label">
                        Total Roadbed Completed ({embankmentSummary?.layerName || 'Embankment'})
                      </p>
                      <p className="headline-value">
                        {Number(embankmentSummary?.kmDone ?? 0).toFixed(3)} km
                      </p>
                      <p className="headline-sub">
                        Planned to date: {Number(embankmentSummary?.plannedKmToDate ?? 0).toFixed(3)} km
                        {summary?.asOf ? ` • As of ${formatIstDateTime(summary.asOf)}` : ''}
                      </p>
                    </div>
                    <div>
                      <DaysBehindBadge days={embankmentSummary?.daysBehind ?? 0} />
                    </div>
                  </div>

                  <div className="overview-grid">
                    {overviewLayers.map((layer) => {
                      const done = Number(layer.kmDone) || 0;
                      const planned = Number(layer.plannedKmToDate) || 0;
                      const pct =
                        planned > 0
                          ? Math.min(100, Math.round((done / planned) * 1000) / 10)
                          : done > 0
                          ? 100
                          : 0;

                      return (
                        <div key={layer.layerName} className="layer-card">
                          <div className="layer-card-top">
                            <div>
                              <span className="layer-card-order">L{layer.orderIndex}</span>
                              <span className="layer-card-name">{layer.layerName}</span>
                            </div>
                            <DaysBehindBadge days={layer.daysBehind} />
                          </div>

                          <div className="progress-stats">
                            <span>
                              <strong>{done.toFixed(3)} km</strong> done
                            </span>
                            <span>
                              vs <strong>{planned.toFixed(3)} km</strong> planned
                            </span>
                          </div>

                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{ width: `${pct}%` }}
                            />
                          </div>

                          <div className="progress-stats" style={{ fontSize: '0.77rem' }}>
                            <span>{pct}% of plan to date</span>
                            <span>
                              {done >= planned
                                ? `+${(done - planned).toFixed(3)} km ahead`
                                : `${(planned - done).toFixed(3)} km behind target`}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ===============================================================
              TAB 2: STRIP VIEW
             =============================================================== */}
          {activeTab === 'strip' && (
            <div>
              <div className="card">
                <div className="page-header" style={{ marginBottom: '0.75rem' }}>
                  <div>
                    <h2 className="section-title" style={{ marginBottom: '0.2rem' }}>
                      Road Cross-Section Chainage Strip ({formatChainage(stripData?.start ?? 0)} to{' '}
                      {formatChainage(stripData?.end ?? 20000)})
                    </h2>
                    <p className="page-subtitle">
                      Top layer (BC) at top, base layer (Embankment) at bottom. Click any segment to inspect its RFIs.
                    </p>
                  </div>
                </div>

                <div className="strip-legend">
                  <span className="legend-item">
                    <span className="legend-swatch strip-seg-approved" />
                    Approved
                  </span>
                  <span className="legend-item">
                    <span className="legend-swatch strip-seg-under_inspection" />
                    Under inspection
                  </span>
                  <span className="legend-item">
                    <span className="legend-swatch strip-seg-rejected" />
                    Rejected / Needs revision
                  </span>
                  <span className="legend-item">
                    <span className="legend-swatch strip-seg-not_started" />
                    Not started
                  </span>
                </div>

                {stripLayersTopDown.length === 0 ? (
                  <div className="empty-state">No chainage strip data available.</div>
                ) : (
                  <div className="strip-scroll-wrap">
                    <div className="strip-canvas">
                      {/* Ruler: tick marks every 1 km, labels every 2 km + start & end */}
                      <div className="strip-ruler-row">
                        <div className="strip-label-col" style={{ fontSize: '0.75rem', color: '#64748b' }}>
                          Chainage
                        </div>
                        <div className="strip-ruler-track">
                          {rulerTicks.map((tick) => (
                            <div
                              key={tick.metres}
                              className={`strip-tick ${tick.isFirst ? 'first' : ''} ${
                                tick.isLast ? 'last' : ''
                              }`}
                              style={{ left: `${tick.pct}%` }}
                            >
                              {tick.label && (
                                <span className="strip-tick-label">{tick.label}</span>
                              )}
                              <span className="strip-tick-mark" />
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Layer Bars (BC at top -> Embankment at bottom) */}
                      {stripLayersTopDown.map((layer) => {
                        const pkgStart = stripData.start ?? 0;
                        const pkgEnd = stripData.end ?? 20000;
                        const span = pkgEnd - pkgStart;

                        return (
                          <div key={layer.layerName} className="strip-layer-row">
                            <div className="strip-label-col">
                              {layer.layerName}
                            </div>
                            <div className="strip-track">
                              {(layer.segments || []).map((seg) => {
                                const leftPct = ((seg.from - pkgStart) / span) * 100;
                                const widthPct = ((seg.to - seg.from) / span) * 100;
                                const isSelected =
                                  selectedSegment &&
                                  selectedSegment.layerName === layer.layerName &&
                                  selectedSegment.from === seg.from &&
                                  selectedSegment.to === seg.to;
                                const lengthM = seg.to - seg.from;
                                const rangeLabel = `${seg.fromChainage} to ${seg.toChainage}`;
                                const statusLabel = STATUS_LABELS[seg.status] || seg.status;

                                return (
                                  <button
                                    key={`${seg.from}-${seg.to}`}
                                    type="button"
                                    disabled={loadingStretch}
                                    className={`strip-seg strip-seg-${seg.status} ${
                                      isSelected ? 'selected' : ''
                                    }`}
                                    style={{
                                      left: `${leftPct}%`,
                                      width: `${widthPct}%`,
                                    }}
                                    title={`${layer.layerName} | ${rangeLabel} | ${statusLabel} | ${lengthM} m`}
                                    aria-label={`${layer.layerName} ${rangeLabel} ${statusLabel}`}
                                    onClick={() => handleSelectSegment(layer.layerName, seg)}
                                    onMouseEnter={(e) =>
                                      setTooltip({
                                        x: e.clientX,
                                        y: e.clientY,
                                        layerName: layer.layerName,
                                        rangeLabel,
                                        statusLabel,
                                        lengthM,
                                      })
                                    }
                                    onMouseMove={(e) =>
                                      setTooltip((prev) =>
                                        prev ? { ...prev, x: e.clientX, y: e.clientY } : null
                                      )
                                    }
                                    onMouseLeave={() => setTooltip(null)}
                                  />
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {tooltip && (
                <div
                  className="strip-tooltip"
                  style={{
                    left: `${Math.min(window.innerWidth - 230, tooltip.x + 14)}px`,
                    top: `${Math.max(12, tooltip.y - 68)}px`,
                  }}
                >
                  <div>
                    <strong>{tooltip.layerName}</strong> — <span className="mono">{tooltip.rangeLabel}</span>
                  </div>
                  <div>
                    Status: <strong>{tooltip.statusLabel}</strong> ({tooltip.lengthM} m)
                  </div>
                </div>
              )}

              {/* Selected Stretch RFIs Panel */}
              {selectedSegment && (
                <div className="card">
                  <div className="page-header" style={{ marginBottom: '0.85rem' }}>
                    <div>
                      <h3 className="section-title" style={{ marginBottom: '0.2rem' }}>
                        Stretch Details: {selectedSegment.layerName} (
                        <span className="mono">
                          {selectedSegment.fromChainage} to {selectedSegment.toChainage}
                        </span>
                        )
                      </h3>
                      <p className="page-subtitle">
                        Status: <strong>{STATUS_LABELS[selectedSegment.status] || selectedSegment.status}</strong> • Length:{' '}
                        <strong>{selectedSegment.to - selectedSegment.from} m</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={loadingStretch}
                      onClick={() => {
                        setSelectedSegment(null);
                        setStretchRfis([]);
                      }}
                    >
                      Clear selection
                    </button>
                  </div>

                  {stretchError && (
                    <Banner
                      type="error"
                      title="Could not load stretch RFIs"
                      message={stretchError}
                    />
                  )}

                  {loadingStretch ? (
                    <div className="empty-state">Loading RFIs on this stretch...</div>
                  ) : stretchRfis.length === 0 ? (
                    <div className="empty-state">No RFIs on this stretch</div>
                  ) : (
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>RFI Number</th>
                            <th>Status</th>
                            <th>Chainage Range</th>
                            <th>Revision</th>
                            <th>Updated (IST)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stretchRfis.map((rfi) => (
                            <tr key={rfi.id}>
                              <td className="mono">
                                <Link to={`/rfis/${rfi.id}`}>
                                  <strong>{rfi.rfiNumber || rfi.rfi_number}</strong>
                                </Link>
                              </td>
                              <td>
                                <StatusBadge status={rfi.status} />
                              </td>
                              <td className="mono">
                                {rfi.fromChainage} to {rfi.toChainage}
                              </td>
                              <td>R{rfi.revision ?? 0}</td>
                              <td style={{ fontSize: '0.83rem' }}>
                                {formatIstDateTime(rfi.updated_at)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ===============================================================
              TAB 3: PLAN VS ACTUAL
             =============================================================== */}
          {activeTab === 'pva' && (
            <div className="card">
              <div className="page-header" style={{ marginBottom: '0.9rem' }}>
                <div>
                  <h2 className="section-title" style={{ marginBottom: '0.2rem' }}>
                    Cumulative Plan vs. Actual Progress
                  </h2>
                  <p className="page-subtitle">
                    Select a road layer to inspect monthly cumulative curves and schedule variance
                  </p>
                </div>
              </div>

              {!planVsActual?.layers?.length ? (
                <div className="empty-state">No plan vs. actual data available.</div>
              ) : (
                <>
                  <div className="layer-pill-bar">
                    {[...planVsActual.layers]
                      .sort((a, b) => a.orderIndex - b.orderIndex)
                      .map((layer) => (
                        <button
                          key={layer.layerName}
                          type="button"
                          className={`layer-pill-btn ${
                            selectedLayerPva?.layerName === layer.layerName ? 'active' : ''
                          }`}
                          onClick={() => setSelectedChartLayer(layer.layerName)}
                        >
                          {layer.orderIndex}. {layer.layerName}
                        </button>
                      ))}
                  </div>

                  {selectedLayerPva && (
                    <>
                      <div style={{ width: '100%', height: 340 }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart
                            data={chartData}
                            margin={{ top: 12, right: 24, left: 10, bottom: 10 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis
                              dataKey="monthLabel"
                              tick={{ fontSize: 12, fill: '#475569' }}
                            />
                            <YAxis
                              tick={{ fontSize: 12, fill: '#475569' }}
                              label={{
                                value: 'km',
                                angle: -90,
                                position: 'insideLeft',
                                style: { fill: '#475569', fontWeight: 600 },
                              }}
                            />
                            <Tooltip
                              formatter={(value, name) =>
                                value === null || value === undefined
                                  ? ['Future month', name]
                                  : [`${Number(value).toFixed(3)} km`, name]
                              }
                            />
                            <Legend />
                            <Line
                              type="monotone"
                              dataKey="planned"
                              name="Planned cumulative (km)"
                              stroke="#0284c7"
                              strokeWidth={2.2}
                              strokeDasharray="6 4"
                              dot={{ r: 4 }}
                            />
                            <Line
                              type="monotone"
                              dataKey="actual"
                              name="Actual cumulative (km)"
                              stroke="#16a34a"
                              strokeWidth={2.6}
                              connectNulls={false}
                              dot={{ r: 4 }}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '0.75rem',
                          marginTop: '1rem',
                          marginBottom: '0.9rem',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                          <strong>{selectedLayerPva.layerName} Schedule Status:</strong>
                          <DaysBehindBadge days={selectedLayerPva.daysBehind} />
                        </div>
                      </div>

                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Month</th>
                              <th>Planned Cumulative (km)</th>
                              <th>Actual Cumulative (km)</th>
                              <th>Variance (km)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {chartData.map((row) => {
                              const hasActual = row.actual !== null && row.actual !== undefined;
                              const variance = hasActual
                                ? Number(row.actual) - Number(row.planned || 0)
                                : null;

                              return (
                                <tr key={row.monthRaw}>
                                  <td>
                                    <strong>{row.monthLabel}</strong>
                                  </td>
                                  <td className="mono">
                                    {row.planned !== null ? Number(row.planned).toFixed(3) : '—'}
                                  </td>
                                  <td className="mono">
                                    {hasActual ? Number(row.actual).toFixed(3) : '—'}
                                  </td>
                                  <td className="mono">
                                    {variance === null ? (
                                      '—'
                                    ) : (
                                      <span
                                        style={{
                                          color: variance >= 0 ? '#15803d' : '#b91c1c',
                                          fontWeight: 600,
                                        }}
                                      >
                                        {variance >= 0 ? `+${variance.toFixed(3)}` : variance.toFixed(3)}
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {/* ===============================================================
              TAB 4: STUCK STRETCHES
             =============================================================== */}
          {activeTab === 'stuck' && (
            <div>
              <section className="card">
                <h2 className="section-title">
                  Approved but next layer not started (over 30 days)
                </h2>

                {!stuckData?.stuckStretches?.length ? (
                  <div className="empty-state">Nothing stuck, great.</div>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Layer</th>
                          <th>Next Layer</th>
                          <th>Chainage Range</th>
                          <th>Approved On (IST)</th>
                          <th>Days Waiting</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stuckData.stuckStretches.map((item, idx) => (
                          <tr key={`${item.layerName}-${item.from}-${item.to}-${idx}`}>
                            <td>
                              <strong>{item.layerName}</strong>
                            </td>
                            <td>{item.nextLayerName}</td>
                            <td className="mono">
                              {item.fromChainage} to {item.toChainage}
                            </td>
                            <td style={{ fontSize: '0.84rem' }}>
                              {formatIstDate(item.approvedAt)}
                            </td>
                            <td>
                              <span
                                className={`badge ${
                                  item.daysWaiting >= 60 ? 'badge-overdue' : 'badge-amber'
                                }`}
                              >
                                {item.daysWaiting} days
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="card">
                <h2 className="section-title">
                  Waiting for inspection over {stuckData?.overdueThresholdHours ?? 48} hours
                </h2>

                {!stuckData?.waitingInspection?.length ? (
                  <div className="empty-state">Nothing stuck, great.</div>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>RFI Number</th>
                          <th>Layer</th>
                          <th>Chainage Range</th>
                          <th>Status</th>
                          <th>Submitted At (IST)</th>
                          <th>Hours Waiting</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stuckData.waitingInspection.map((item) => (
                          <tr key={item.id || item.rfiNumber}>
                            <td className="mono">
                              {item.id ? (
                                <Link to={`/rfis/${item.id}`}>
                                  <strong>{item.rfiNumber}</strong>
                                </Link>
                              ) : (
                                <strong>{item.rfiNumber}</strong>
                              )}
                            </td>
                            <td>{item.layerName}</td>
                            <td className="mono">
                              {item.fromChainage} to {item.toChainage}
                            </td>
                            <td>
                              <StatusBadge status={item.status} />
                            </td>
                            <td style={{ fontSize: '0.84rem' }}>
                              {formatIstDateTime(item.submittedAt)}
                            </td>
                            <td>
                              <span className="badge badge-overdue">
                                {item.hoursWaiting} h
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ===============================================================
              TAB 5: UPLOAD PLAN (PM & ADMIN ONLY)
             =============================================================== */}
          {activeTab === 'upload' && canUploadPlan && (
            <div>
              {/* Currently Saved Plan */}
              <section className="card">
                <h2 className="section-title">Currently Saved Monthly Plan ({PACKAGE_CODE})</h2>

                {savedPlanByMonth.length === 0 ? (
                  <div className="empty-state">No monthly plan rows saved yet.</div>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Month</th>
                          {LAYER_ORDER.map((layer) => (
                            <th key={layer}>{layer} (km)</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {savedPlanByMonth.map((row) => (
                          <tr key={row.month}>
                            <td>
                              <strong>{formatMonthLabel(row.month)}</strong>{' '}
                              <span className="mono" style={{ fontSize: '0.76rem', color: '#64748b' }}>
                                ({row.month})
                              </span>
                            </td>
                            {LAYER_ORDER.map((layer) => (
                              <td key={layer} className="mono">
                                {row.values[layer] !== undefined
                                  ? Number(row.values[layer]).toFixed(3)
                                  : '—'}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Editable Plan Grid */}
              <section className="card">
                <div className="page-header" style={{ marginBottom: '0.85rem' }}>
                  <div>
                    <h2 className="section-title" style={{ marginBottom: '0.2rem' }}>
                      Edit Monthly Plan Grid
                    </h2>
                    <p className="page-subtitle">
                      Enter planned kilometres per month and layer, then save to update progress targets
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={savingPlan}
                    onClick={handleAddMonthRow}
                  >
                    + Add month
                  </button>
                </div>

                {planError && (
                  <Banner
                    type="error"
                    title="Plan Validation / Save Error"
                    message={planError}
                    onDismiss={() => setPlanError(null)}
                  />
                )}

                <form onSubmit={handleSavePlan}>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Month (YYYY-MM)</th>
                          {LAYER_ORDER.map((layer) => (
                            <th key={layer}>{layer} (km)</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {editRows.map((row, rowIdx) => (
                          <tr key={rowIdx}>
                            <td>
                              <input
                                type="text"
                                className="plan-month-input mono"
                                value={row.month}
                                placeholder="2026-12"
                                disabled={savingPlan}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setEditRows((prev) =>
                                    prev.map((item, idx) =>
                                      idx === rowIdx ? { ...item, month: val } : item
                                    )
                                  );
                                }}
                              />
                            </td>
                            {LAYER_ORDER.map((layer) => (
                              <td key={layer}>
                                <input
                                  type="number"
                                  step="0.001"
                                  min="0"
                                  className="plan-grid-input mono"
                                  value={row.values[layer] ?? ''}
                                  placeholder="0.000"
                                  disabled={savingPlan}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setEditRows((prev) =>
                                      prev.map((item, idx) =>
                                        idx === rowIdx
                                          ? {
                                              ...item,
                                              values: { ...item.values, [layer]: val },
                                            }
                                          : item
                                      )
                                    );
                                  }}
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="form-actions">
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={savingPlan}
                    >
                      {savingPlan ? 'Saving plan...' : 'Save plan'}
                    </button>
                  </div>
                </form>
              </section>

              {/* Paste CSV & Download Template */}
              <section className="card">
                <div className="page-header" style={{ marginBottom: '0.75rem' }}>
                  <div>
                    <h2 className="section-title" style={{ marginBottom: '0.2rem' }}>
                      Bulk Import via CSV
                    </h2>
                    <p className="page-subtitle">
                      Paste rows in format <code className="mono">layer,month,plannedKm</code> (for example:{' '}
                      <code className="mono">GSB,2026-12,1.5</code>)
                    </p>
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={savingPlan}
                    onClick={handleDownloadTemplate}
                  >
                    Download template
                  </button>
                </div>

                <div className="form-group">
                  <textarea
                    className="textarea mono"
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    disabled={savingPlan}
                    placeholder={`layer,month,plannedKm\nGSB,2026-12,1.5\nWMM,2026-12,1.2`}
                  />
                </div>

                <div className="form-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={savingPlan}
                    onClick={handleParseCsv}
                  >
                    Parse CSV into grid
                  </button>
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}