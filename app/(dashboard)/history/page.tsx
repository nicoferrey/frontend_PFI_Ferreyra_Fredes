"use client";

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  History,
  Plus,
  CloudRain,
  Download,
  Trash2,
  Pencil,
  X,
  CheckCircle2,
  Droplets,
  SunMedium,
  ShieldAlert,
  Calendar,
  SlidersHorizontal,
  Layers,
  Sparkles,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  CalendarCheck,
  ClipboardCheck,
  Scale
} from 'lucide-react';
import { useDashboard, formatDate, formatMetric, isLaminaSnapshotFresh } from '../context';
import { fieldDateString, shiftFieldDate, fieldDateTimeIso, fieldEventDate, fieldEventTime } from '@/lib/field-dates';
import { describeTimelineKc } from '@/lib/kc';
import { useAuth } from '@/lib/auth-context';
import { CustomSelect, SelectOption } from '@/components/custom-select';
import { CustomDatePicker } from '@/components/custom-date-picker';
import { CustomTimePicker } from '@/components/custom-time-picker';
import { PageHeader } from '@/components/page-header';
import { HeaderButton } from '@/components/header-button';
import { KpiCard } from '@/components/kpi-card';
import { ModalPortal } from '@/components/modal-portal';
import { CustomDialog } from '@/components/custom-dialog';
import { TableSkeleton, MobileCardsSkeleton, ChartSkeleton } from '@/components/skeleton-loaders';
import {
  getIrrigationEventsApi,
  getNdviHistoryApi,
  getRainfallEventsApi,
  getTeamMembersApi,
  createRainfallEventApi,
  createIrrigationEventApi,
  deleteIrrigationEventApi,
  deleteRainfallEventApi,
  updateIrrigationEventApi,
  updateRainfallEventApi,
  exportReportBlobApi,
  getRecommendationFollowupApi,
  getReportsSummaryApi,
  reportFollowupTotals,
  IrrigationEvent,
  NdviHistoryItem,
  RainfallEvent,
  RecommendationFollowupDay,
  ReportsSummary,
} from '@/lib/api';

function publishedMillimeters(value: number | null): string {
  if (value == null) return '';
  return value.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function appliedFollowupLabel(day: RecommendationFollowupDay): string {
  if (day.applied_mm == null) return '';
  if (day.applied_mm === 0 && !day.irrigation_registered) return 'No se registró riego';
  return `${publishedMillimeters(day.applied_mm)} mm`;
}

function stressFollowupLabel(value: boolean | null): string {
  if (value == null) return 'Desconocido';
  return value ? 'En estrés' : 'Sin estrés';
}

export default function DashboardHistoryPage() {
  const {
    lotsData,
    selectedLotId,
    setSelectedLotId,
    selectedField,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    realHistory,
    isLoadingHistory,
    historyReloadTrigger,
    setHistoryReloadTrigger,
    teamMembers,
    setTeamMembers,
    fieldSnapshots,
    isRefreshingAgents,
    historyLoadError,
  } = useDashboard();
  const { currentFarmId } = useAuth();

  // Mapped options for custom dropdown
  const lotSelectOptions: SelectOption[] = useMemo(() => {
    return lotsData.map((lot) => ({
      value: lot.id,
      label: lot.name,
      sublabel: `${lot.crop} · ${lot.areaHa} ha`,
    }));
  }, [lotsData]);

  // Reports and Local Loading States
  const isLoadingReports = isLoadingHistory;
  const reportTotals = useMemo(() => realHistory.length ? {
    irrigation: realHistory.reduce((sum, day) => sum + day.irrigation_mm, 0),
    rain: realHistory.reduce((sum, day) => sum + day.rain_mm, 0),
    etc: realHistory.reduce((sum, day) => sum + day.etc_mm, 0),
    stressDays: realHistory.filter(day => day.under_stress).length,
  } : null, [realHistory]);
  const irrigationVolume = reportTotals && selectedField?.area_ha != null
    ? reportTotals.irrigation * 10 * selectedField.area_ha : null;
  const [irrigationEvents, setIrrigationEvents] = useState<IrrigationEvent[]>([]);
  const [rainfallEvents, setRainfallEvents] = useState<RainfallEvent[]>([]);
  const [ndviHistory, setNdviHistory] = useState<NdviHistoryItem[]>([]);
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);
  const [followupDays, setFollowupDays] = useState<RecommendationFollowupDay[]>([]);
  const [followupError, setFollowupError] = useState<string | null>(null);
  const [isLoadingFollowup, setIsLoadingFollowup] = useState(false);
  const [reportSummary, setReportSummary] = useState<ReportsSummary | null>(null);

  // Export report dropdown state & ref
  const [isExportDropdownOpen, setIsExportDropdownOpen] = useState(false);
  const exportDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (exportDropdownRef.current && !exportDropdownRef.current.contains(e.target as Node)) {
        setIsExportDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Unified event registration modal state (Riego / Lluvia)
  const [isEventModalOpen, setIsEventModalOpen] = useState(false);
  const [eventForm, setEventForm] = useState<{
    type: 'riego' | 'lluvia';
    date: string;
    time: string;
    amount_mm: string;
    method: string;
    notes: string;
  }>({
    type: 'riego',
    date: fieldDateString(),
    time: '12:00',
    amount_mm: '',
    method: 'Pivote Central',
    notes: '',
  });
  const [isSubmittingEvent, setIsSubmittingEvent] = useState(false);
  const [eventFormSuccess, setEventFormSuccess] = useState(false);

  // Edit event modal state
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);
  const [editFormSuccess, setEditFormSuccess] = useState(false);
  const [deletedEventIds, setDeletedEventIds] = useState<Set<string>>(new Set());
  const [editedEventOverrides, setEditedEventOverrides] = useState<Record<string, { amount_mm: number; notes: string; applied_at: string; method?: string }>>({});
  const [editingEvent, setEditingEvent] = useState<{
    type: 'riego' | 'lluvia';
    id: string | number;
    date: string;
    time: string;
    amount_mm: string;
    method?: string;
    notes: string;
  } | null>(null);

  // Custom Dialog State for alerts & confirmations
  const [dialogState, setDialogState] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    variant?: 'danger' | 'warning' | 'info' | 'error' | 'success';
    isConfirm?: boolean;
    confirmText?: string;
    onConfirm?: () => void | boolean | Promise<void | boolean>;
  }>({
    isOpen: false,
    title: '',
    description: '',
  });

  // Selected Lot object (with real history overlay)
  const selectedLot = useMemo(() => {
    const baseLot = lotsData.find((l) => l.id === selectedLotId) || lotsData[0];
    if (baseLot && realHistory.length > 0 && selectedField && String(selectedField.id) === selectedLotId) {
      const mappedTimeline = realHistory.map((day) => {
        const parts = day.date.split('-');
        const dateLabel = parts.length === 3 ? `${parts[2]}/${parts[1]}` : day.date;
        const d = new Date(`${day.date}T12:00:00`);
        const dayLabel = d.toLocaleDateString('es-AR', { weekday: 'short' });

        return {
          date: dateLabel,
          dayLabel,
          dr_mm: day.dr_mm,
          au_mm: day.au_mm,
          afd_mm: day.afd_mm,
          raw_mm: day.raw_mm || day.afd_mm,
          taw_mm: day.taw_mm,
          irrigation_mm: day.irrigation_mm > 0 ? day.irrigation_mm : undefined,
          rain_mm: day.rain_mm > 0 ? day.rain_mm : undefined,
          ndvi: day.ndvi,
          kc: day.kc,
          kc_source: day.kc_source,
          cycle_day: day.cycle_day,
          kc_stage: day.kc_stage,
          kc_stage_inferred: day.kc_stage_inferred,
          under_stress: day.under_stress,
          rain_source: day.rain_source,
        };
      });

      return {
        ...baseLot,
        timeline: mappedTimeline,
      };
    }
    return baseLot;
  }, [lotsData, selectedLotId, realHistory, selectedField]);

  const fieldId = selectedField?.id;
  useEffect(() => {
    setIrrigationEvents([]);
    setRainfallEvents([]);
    setNdviHistory([]);
    setIsLoadingEvents(fieldId != null);
    if (fieldId == null) return;
    let isCancelled = false;
    Promise.all([
      getIrrigationEventsApi(fieldId, dateFrom, dateTo),
      getRainfallEventsApi(fieldId, dateFrom, dateTo),
    ]).then(([irrigation, rainfall]) => {
      if (!isCancelled) {
        setIrrigationEvents(irrigation);
        setRainfallEvents(rainfall);
        setIsLoadingEvents(false);
      }
    });
    getNdviHistoryApi(fieldId, shiftFieldDate(dateFrom, -60), dateTo, undefined, false, true).then(items => {
      if (!isCancelled) setNdviHistory(items);
    });
    return () => { isCancelled = true; };
  }, [fieldId, dateFrom, dateTo, historyReloadTrigger]);

  useEffect(() => {
    setFollowupDays([]);
    setReportSummary(null);
    setFollowupError(null);
    if (fieldId == null) {
      setIsLoadingFollowup(false);
      return;
    }
    let isCancelled = false;
    setIsLoadingFollowup(true);
    getRecommendationFollowupApi(fieldId, dateFrom, dateTo).then(
      (days) => { if (!isCancelled) setFollowupDays(days); },
      (error) => {
        if (!isCancelled) setFollowupError(error instanceof Error ? error.message : 'No se pudo cargar el seguimiento de la lámina.');
      },
    ).finally(() => { if (!isCancelled) setIsLoadingFollowup(false); });
    getReportsSummaryApi(fieldId, dateFrom, dateTo).then((summary) => {
      if (!isCancelled) setReportSummary(summary);
    });
    return () => { isCancelled = true; };
  }, [fieldId, dateFrom, dateTo, historyReloadTrigger]);

  useEffect(() => {
    let isCancelled = false;
    setTeamMembers([]);
    if (currentFarmId) {
      getTeamMembersApi(currentFarmId).then(team => {
        if (!isCancelled) setTeamMembers(team);
      }).catch(error => console.error('Error loading history team:', error));
    }
    return () => { isCancelled = true; };
  }, [currentFarmId, setTeamMembers]);

  // Consolidated list of events for History Tab (Manual + Climatic Rainfall & Irrigation)
  const consolidatedEvents = useMemo(() => {
    const getMemberName = (uuid?: string) => {
      if (!uuid) return 'Nombre no disponible';
      const member = teamMembers.find((m) => String(m.id) === String(uuid));
      if (member) {
        return member.name || `${member.first_name || ''} ${member.last_name || ''}`.trim() || 'Nombre no disponible';
      }
      return 'Nombre no disponible';
    };

    const eventDateKey = (value: string) => fieldEventDate(value);
    const formatDateLabel = (value: string) => {
      const [year, month, day] = value.split('-');
      return year && month && day ? `${day}/${month}` : value;
    };
    const ndviObservations = [
      ...realHistory
        .filter((day) => typeof day.ndvi === 'number')
        .map((day) => ({ date: day.date, value: day.ndvi as number })),
      ...ndviHistory.map((item) => ({ date: item.date, value: item.ndvi_mean })),
    ]
      .filter((item, index, items) => items.findIndex((other) => other.date === item.date) === index)
      .sort((a, b) => a.date.localeCompare(b.date));

    const selectedLotNdvi = selectedLot?.ndviDataAvailable ? selectedLot.ndviCurrent : null;

    const findNdviForDate = (dateKey: string, fallback?: number | null) => {
      // 1. Direct check in realHistory (backend daily hydric history with ndvi_is_interpolated)
      const dayHistory = realHistory.find((d) => d.date === dateKey);
      if (dayHistory && typeof dayHistory.ndvi === 'number') {
        const isInterpolated = dayHistory.ndvi_is_interpolated ?? false;
        const sourceDate = dayHistory.ndvi_source_date || dayHistory.date;
        return {
          value: dayHistory.ndvi,
          date: sourceDate,
          exact: !isInterpolated,
        };
      }

      // 2. Check ndviObservations (from getNdviHistoryApi)
      const exact = ndviObservations.find((item) => item.date === dateKey);
      if (exact) return { ...exact, exact: true };

      const previous = [...ndviObservations]
        .reverse()
        .find((item) => item.date <= dateKey);
      if (previous) return { ...previous, exact: false };

      const next = ndviObservations.find((item) => item.date >= dateKey);
      if (next) return { ...next, exact: false };

      if (typeof fallback === 'number' && fallback > 0) return { date: dateKey, value: fallback, exact: true };
      if (typeof selectedLotNdvi === 'number' && selectedLot?.ndviObservationDate) return { date: selectedLot.ndviObservationDate, value: selectedLotNdvi, exact: false };

      return null;
    };

    const formatNdviObservation = (dateKey: string, fallback?: number | null, originalNotes?: string) => {
      const observation = findNdviForDate(dateKey, fallback);
      let ndviText = '';
      if (observation) {
        if (observation.exact || observation.date === dateKey) {
          ndviText = `NDVI del día: ${observation.value.toFixed(2)}`;
        } else if (observation.date < dateKey) {
          ndviText = `NDVI ${observation.value.toFixed(2)} (interpolado del ${formatDateLabel(observation.date)})`;
        } else {
          ndviText = `NDVI ${observation.value.toFixed(2)} (toma satelital ${formatDateLabel(observation.date)})`;
        }
      }
      return originalNotes ? `${ndviText ? ndviText + ' | ' : ''}${originalNotes}` : ndviText;
    };

    // 1. Manual irrigation events from API
    const mappedIrrig = irrigationEvents.map((e) => ({
      id: e.id,
      type: 'riego' as const,
      applied_at: e.applied_at,
      amount_mm: e.amount_mm,
      method: e.method || 'Manual Campo',
      notes: formatNdviObservation(eventDateKey(e.applied_at), null, e.notes),
      registered_by: e.registered_by_name || getMemberName(e.registered_by),
      isManual: true,
    }));

    // 2. Manual rainfall events from API
    const mappedRain = rainfallEvents.map((e) => ({
      id: e.id,
      type: 'lluvia' as const,
      applied_at: e.recorded_at,
      amount_mm: e.amount_mm,
      method: 'Pluviómetro Manual',
      notes: formatNdviObservation(eventDateKey(e.recorded_at), null, e.notes),
      registered_by: e.registered_by_name || getMemberName(e.registered_by),
      isManual: true,
    }));

    const manualEvents = [...mappedIrrig, ...mappedRain];

    // Set of manual event date keys to avoid duplicating climatic rain on dates with manual rain
    const manualDateKeys = new Set(
      manualEvents.map((m) => {
        const d = fieldEventDate(m.applied_at);
        return `${d}-${m.type}`;
      })
    );

    // 3. Climatic rain & irrigation events from active lot timeline (Open-Meteo & FAO-56 model)
    const climaticEvents: any[] = [];
    if (realHistory.length > 0) {
      realHistory.forEach((day, idx) => {
        const normalizedDate = day.date;
        const isoDate = `${normalizedDate}T08:00:00Z`;

        // Climatic Rain (if no manual rain registered on this date)
        if (day.rain_mm && day.rain_mm > 0 && !manualDateKeys.has(`${normalizedDate}-lluvia`)) {
          climaticEvents.push({
            id: `climate-r-${idx}`,
            type: 'lluvia' as const,
            applied_at: isoDate,
            amount_mm: day.rain_mm,
            method: day.rain_source === 'manual' ? 'Pluviómetro Manual' : 'Estación Open-Meteo',
            notes: formatNdviObservation(normalizedDate, day.ndvi),
            registered_by: day.rain_source === 'manual' ? 'Registro manual diario' : (day.rain_source || 'Fuente meteorológica'),
            isManual: false,
          });
        }

        // Irrigation from timeline model (if no manual irrigation registered on this date)
        if (day.irrigation_mm && day.irrigation_mm > 0 && !manualDateKeys.has(`${normalizedDate}-riego`)) {
          climaticEvents.push({
            id: `climate-i-${idx}`,
            type: 'riego' as const,
            applied_at: isoDate,
            amount_mm: day.irrigation_mm,
            method: 'Riego acumulado en balance diario',
            notes: formatNdviObservation(normalizedDate, day.ndvi),
            registered_by: 'Sistema AgroMAS',
            isManual: false,
          });
        }
      });
    }

    // Merge both manual entries and climatic rain entries!
    const consolidated = [...manualEvents, ...climaticEvents]
      .filter((evt) => !deletedEventIds.has(String(evt.id)))
      .map((evt) => {
        const override = editedEventOverrides[String(evt.id)];
        if (override) {
          return {
            ...evt,
            amount_mm: override.amount_mm,
            notes: override.notes,
            applied_at: override.applied_at,
            method: override.method || evt.method,
          };
        }
        return evt;
      });

    if (consolidated.length > 0) {
      return consolidated.sort(
        (a, b) => new Date(b.applied_at).getTime() - new Date(a.applied_at).getTime()
      );
    }

    return [];
  }, [irrigationEvents, rainfallEvents, ndviHistory, realHistory, teamMembers, selectedLot, deletedEventIds, editedEventOverrides]);

  // Pagination state for consolidated events table (5 items per page)
  const [currentPage, setCurrentPage] = useState(1);
  const EVENTS_PER_PAGE = 5;

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedLotId, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(consolidatedEvents.length / EVENTS_PER_PAGE));

  const paginatedEvents = useMemo(() => {
    const startIndex = (currentPage - 1) * EVENTS_PER_PAGE;
    return consolidatedEvents.slice(startIndex, startIndex + EVENTS_PER_PAGE);
  }, [consolidatedEvents, currentPage]);

  // Handler for unified event registration (Riego or Lluvia)
  const handleSaveEvent = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedField) return;
    setIsSubmittingEvent(true);
    try {
      const isoDate = fieldDateTimeIso(eventForm.date, eventForm.time);
      const amount = Number(eventForm.amount_mm);
      if (!eventForm.amount_mm.trim() || !Number.isFinite(amount) || amount <= 0) throw new Error('Ingresá milímetros mayores a cero.');
      const result = eventForm.type === 'riego'
        ? await createIrrigationEventApi(selectedField.id, {
          applied_at: isoDate, amount_mm: amount, method: eventForm.method, notes: eventForm.notes,
        })
        : await createRainfallEventApi(selectedField.id, {
          recorded_at: isoDate, amount_mm: amount, notes: eventForm.notes,
        });
      if (!result.ok) throw new Error(typeof result.data?.detail === 'string' ? result.data.detail : 'No se pudo registrar el evento.');
      setEventFormSuccess(true);
      setTimeout(() => {
        setEventFormSuccess(false); setIsEventModalOpen(false);
        setHistoryReloadTrigger((previous) => previous + 1);
        setEventForm({ type: 'riego', date: fieldDateString(), time: '12:00', amount_mm: '', method: selectedField.irrigation_system, notes: '' });
      }, 1000);
    } catch (error) { alert(error instanceof Error ? error.message : 'No se pudo registrar el evento.'); }
    finally { setIsSubmittingEvent(false); }
  };

  // Quick preset helper for date range filter
  const handleApplyQuickDatePreset = (days: number) => {
    const today = fieldDateString();
    setDateTo(today);
    setDateFrom(shiftFieldDate(today, -days));
  };

  // Handler to delete event (irrigation or rainfall)
  const handleDeleteEvent = (type: 'riego' | 'lluvia', eventId: string | number) => {
    if (!selectedField) return;
    const idStr = String(eventId);
    if (idStr.startsWith('climate') || idStr.startsWith('auto')) return;
    setDialogState({
      isOpen: true, title: `Eliminar evento de ${type}`,
      description: 'Esta acción actualizará el historial del lote.',
      variant: 'danger', isConfirm: true, confirmText: 'Eliminar',
      onConfirm: async () => {
        const deleted = type === 'riego'
          ? await deleteIrrigationEventApi(selectedField.id, eventId)
          : await deleteRainfallEventApi(selectedField.id, eventId);
        if (!deleted) {
          setDialogState({ isOpen: true, title: 'No se pudo eliminar', description: 'El registro no se modificó.', variant: 'error', isConfirm: false });
          return false;
        }
        setDeletedEventIds((previous) => new Set(previous).add(idStr));
        setHistoryReloadTrigger((previous) => previous + 1);
      },
    });
  };

  // Handler to update event (irrigation or rainfall)
  const handleUpdateEvent = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedField || !editingEvent) return;
    const id = String(editingEvent.id);
    if (id.startsWith('climate') || id.startsWith('auto')) return;
    setIsSubmittingEdit(true);
    try {
      const isoDate = fieldDateTimeIso(editingEvent.date, editingEvent.time);
      const amount = Number(editingEvent.amount_mm);
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Milímetros inválidos.');
      const result = editingEvent.type === 'riego'
        ? await updateIrrigationEventApi(selectedField.id, editingEvent.id, {
          applied_at: isoDate, amount_mm: amount, method: editingEvent.method, notes: editingEvent.notes,
        })
        : await updateRainfallEventApi(selectedField.id, editingEvent.id, {
          recorded_at: isoDate, amount_mm: amount, notes: editingEvent.notes,
        });
      if (!result.ok) throw new Error(typeof result.data?.detail === 'string' ? result.data.detail : 'No se pudo actualizar el evento.');
      setEditedEventOverrides((previous) => ({ ...previous, [id]: {
        amount_mm: amount, notes: editingEvent.notes, applied_at: isoDate, method: editingEvent.method,
      } }));
      setEditFormSuccess(true);
      setTimeout(() => {
        setEditFormSuccess(false); setIsEditModalOpen(false); setEditingEvent(null);
        setHistoryReloadTrigger((previous) => previous + 1);
      }, 400);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'No se pudo actualizar el evento.');
    } finally { setIsSubmittingEdit(false); }
  };

  // Handler to export report
  const handleExportReport = async (format: 'csv' | 'xlsx') => {
    if (!selectedField) return;
    try {
      const blob = await exportReportBlobApi(selectedField.id, format, dateFrom, dateTo);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `reporte_balance_lote_${selectedField.id}.${format}`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error('Export failed:', err);
      setDialogState({
        isOpen: true,
        title: 'Error al Exportar',
        description: 'Error al exportar reporte. Asegúrese de que el servidor esté activo.',
        variant: 'error',
        isConfirm: false,
      });
    }
  };

  const handleExportOperationalSummary = () => {
    const escapeCsv = (value: string | number | null | undefined) => {
      const text = value == null ? '' : String(value);
      return `"${text.replace(/"/g, '""')}"`;
    };

    const getNextAction = (status: string) => {
      if (status === 'Sin datos') return 'Sin datos';
      if (status === 'Critico') return 'Revisar riego';
      if (status === 'Atencion') return 'Revisar riego';
      return 'Esperar';
    };

    const getSuggestedWater = (lot: typeof lotsData[number]) => {
      if (lot.recommendedGrossIrrigation_mm !== undefined) return Math.round(lot.recommendedGrossIrrigation_mm);
      return null;
    };

    const getDaysUntilStress = (lot: typeof lotsData[number]) => {
      return lot.isRecommendationPublishable && lot.etcToday_mm !== null && lot.etcToday_mm > 0 && lot.easilyAvailableAFD_mm !== null && lot.deficitDr_mm !== null
        ? Math.max(0, Math.floor((lot.easilyAvailableAFD_mm - lot.deficitDr_mm) / lot.etcToday_mm)) : null;
    };

    const headers = [
      'Lote',
      'Cultivo',
      'Fecha del análisis',
      'Estado',
      'Próxima acción recomendada',
      'Agua disponible (%)',
      'Agua disponible (mm)',
      'Agua faltante (mm)',
      'Agua recomendada para aplicar (mm)',
      'Días estimados hasta estrés',
      'Último riego',
      'Aporte reciente por lluvia',
      'Vigor satelital (NDVI)',
      'Estado del análisis de agentes',
    ];

    const rows = lotsData.map((lot) => {
      const snapshot = fieldSnapshots[lot.id];
      const agentState = isRefreshingAgents
        ? 'Actualizando'
        : !snapshot
        ? 'Incompleto'
        : isLaminaSnapshotFresh(snapshot)
        ? 'OK'
        : 'Sin datos';

      return [
        lot.name,
        lot.crop,
        dateTo,
        lot.hydricStatus,
        getNextAction(lot.hydricStatus),
        lot.waterAvailableAU_pct,
        formatMetric(lot.waterAvailableAU_mm),
        formatMetric(lot.deficitDr_mm),
        getSuggestedWater(lot) ?? 'Sin datos',
        getDaysUntilStress(lot),
        lot.lastIrrigationDate !== '-' ? `${lot.lastIrrigationAmount_mm} mm (${lot.lastIrrigationDate})` : 'Sin registro',
        lot.lastRainDate !== '-' ? `${lot.lastRainAmount_mm} mm (${lot.lastRainDate})` : 'Sin registro',
        lot.ndviDataAvailable ? formatMetric(lot.ndviCurrent, 2) : 'Sin dato',
        agentState,
      ];
    });

    const csvContent = [headers, ...rows]
      .map((row) => row.map(escapeCsv).join(','))
      .join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `resumen_operativo_riego_${dateTo}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const followupTotals = reportFollowupTotals(reportSummary);
  const recommendedTotalLabel = typeof followupTotals.totalRecommended === 'number'
    ? followupTotals.totalRecommended.toLocaleString('es-AR', { maximumFractionDigits: 1 })
    : '—';
  const publishedDaysLabel = typeof followupTotals.publishedDays === 'number' ? String(followupTotals.publishedDays) : '—';
  const irrigationDaysLabel = typeof followupTotals.irrigationDays === 'number' ? String(followupTotals.irrigationDays) : '—';
  const latestHistoryDay = selectedLot?.timeline?.[selectedLot.timeline.length - 1];
  const latestKcLine = latestHistoryDay ? describeTimelineKc(latestHistoryDay) : null;

  return (
    <div className="space-y-6 animate-fade-in">
      {historyLoadError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{historyLoadError}</p>}
      {!lotsData.length && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">No hay lotes registrados cargados. No se muestra historial de demostración.</p>}
      {/* Header card with selection and export actions - PageHeader Component */}
      <PageHeader
        className="relative z-30"
        badge="Historial & Reportes"
        title="Historial y Reportes del"
        titleAccent="Campo"
        action={
          <div className="flex flex-wrap items-center gap-2.5">
            <HeaderButton
              variant="crop"
              icon={<Plus className="h-3.5 w-3.5" />}
              disabled={!selectedField}
              onClick={() => {
                setEventForm({
                  type: 'riego',
                  date: fieldDateString(),
                  time: '12:00',
                  amount_mm: '',
                  method: 'Pivote Central',
                  notes: '',
                });
                setIsEventModalOpen(true);
              }}
            >
              Registrar Evento (Riego / Lluvia)
            </HeaderButton>

            {/* Unified Export Report Dropdown Button */}
            <div className="relative z-50" ref={exportDropdownRef}>
              <HeaderButton
                variant="primary"
                icon={<Download className="h-3.5 w-3.5" />}
                trailingIcon={
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      isExportDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                }
                disabled={!selectedField || isLoadingReports}
                onClick={() => setIsExportDropdownOpen(!isExportDropdownOpen)}
              >
                Exportar Reporte
              </HeaderButton>

              {isExportDropdownOpen && (
                <div className="absolute right-0 mt-2.5 w-72 rounded-2xl border border-slate-200/90 bg-white p-2 shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 z-[100]">
                  <button
                    type="button"
                    onClick={() => {
                      handleExportReport('xlsx');
                      setIsExportDropdownOpen(false);
                    }}
                    disabled={!selectedField || isLoadingReports}
                    className="flex w-full items-start gap-3 rounded-xl p-3 text-left transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100">
                      <FileSpreadsheet className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-900">Reporte Detallado del Lote</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">Formato Excel (.xlsx) con balances y eventos</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      handleExportOperationalSummary();
                      setIsExportDropdownOpen(false);
                    }}
                    disabled={lotsData.length === 0}
                    className="flex w-full items-start gap-3 rounded-xl p-3 text-left transition hover:bg-slate-50 disabled:opacity-50 border-t border-slate-100 mt-1 pt-3"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 border border-sky-100">
                      <FileText className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-900">Resumen Operativo del Campo</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">Formato CSV (.csv) con superficies y métricas</p>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        }
      >
        {/* Modernized Filter bar */}
        <div>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between mb-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
              <SlidersHorizontal className="h-4 w-4 text-crop-600" />
              <span>Filtros de Análisis</span>
            </div>

            {/* Quick date range preset pills */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-medium text-slate-400 mr-1">Rápido:</span>
              <button
                type="button"
                onClick={() => handleApplyQuickDatePreset(7)}
                className="rounded-full border border-slate-200 bg-slate-50 hover:bg-crop-50 hover:border-crop-300 px-3 py-1 text-[11px] font-medium text-slate-700 transition"
              >
                Últimos 7d
              </button>
              <button
                type="button"
                onClick={() => handleApplyQuickDatePreset(30)}
                className="rounded-full border border-slate-200 bg-slate-50 hover:bg-crop-50 hover:border-crop-300 px-3 py-1 text-[11px] font-medium text-slate-700 transition"
              >
                Últimos 30d
              </button>
              <button
                type="button"
                onClick={() => handleApplyQuickDatePreset(90)}
                className="rounded-full border border-slate-200 bg-slate-50 hover:bg-crop-50 hover:border-crop-300 px-3 py-1 text-[11px] font-medium text-slate-700 transition"
              >
                Últimos 90d
              </button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {/* Lote Selector */}
            <div className="relative z-30">
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
                <Layers className="h-3.5 w-3.5 text-crop-600" />
                Lote Activo
              </label>
              <CustomSelect
                options={lotSelectOptions}
                value={selectedLotId}
                onChange={setSelectedLotId}
                placeholder="Seleccionar Lote"
              />
            </div>

            {/* Fecha Desde */}
            <div className="relative z-20">
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
                <Calendar className="h-3.5 w-3.5 text-water-600" />
                Fecha Desde
              </label>
              <CustomDatePicker
                value={dateFrom}
                onChange={setDateFrom}
                placeholder="Fecha inicial"
              />
            </div>

            {/* Fecha Hasta */}
            <div className="relative z-10">
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600">
                <Calendar className="h-3.5 w-3.5 text-water-600" />
                Fecha Hasta
              </label>
              <CustomDatePicker
                value={dateTo}
                onChange={setDateTo}
                placeholder="Fecha final"
              />
            </div>
          </div>
        </div>
      </PageHeader>

      {/* Reports Summary KPI Cards */}
      <div className="grid gap-4 grid-cols-2 md:grid-cols-4">
        {/* 1. Riegos Totales */}
        <KpiCard
          title="Riegos Aplicados"
          value={reportTotals?.irrigation.toFixed(1) ?? '—'}
          unit="mm"
          subtitle={irrigationVolume != null ? `Vol. est: ${irrigationVolume.toLocaleString('es-AR', { maximumFractionDigits: 2 })} m³`
            : isLoadingReports ? 'Cargando datos...' : 'Volumen estimado no disponible'}
          icon={<Droplets className="h-5 w-5" />}
          iconBgColor="bg-water-50 text-water-600 border border-water-200/60"
          isLoading={isLoadingReports}
        />

        {/* 2. Lluvias Totales */}
        <KpiCard
          title="Lluvias Registradas"
          value={reportTotals?.rain.toFixed(1) ?? '—'}
          unit="mm"
          subtitle="Automáticas + manuales"
          icon={<CloudRain className="h-5 w-5" />}
          iconBgColor="bg-sky-50 text-sky-600 border border-sky-200/60"
          isLoading={isLoadingReports}
        />

        {/* 3. Evapotranspiración Acumulada */}
        <KpiCard
          title="Consumo del cultivo (ETc)"
          value={reportTotals?.etc.toFixed(1) ?? '—'}
          unit="mm"
          subtitle="Evapotranspiración acumulada"
          icon={<SunMedium className="h-5 w-5" />}
          iconBgColor="bg-amber-50 text-amber-600 border border-amber-200/60"
          isLoading={isLoadingReports}
        />

        {/* 4. Estrés Hídrico */}
        <KpiCard
          title="Estrés Crítico"
          value={reportTotals?.stressDays ?? '—'}
          unit="días"
          subtitle="Días por encima del umbral de estrés"
          icon={<ShieldAlert className="h-5 w-5" />}
          iconBgColor="bg-rose-50 text-rose-600 border border-rose-200/60"
          isLoading={isLoadingReports}
        />
      </div>

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-3">
        <KpiCard
          title="Lámina publicada"
          value={recommendedTotalLabel}
          unit={typeof followupTotals.totalRecommended === 'number' ? 'mm' : undefined}
          subtitle={followupTotals.totalRecommended === null ? 'Ningún día publicó lámina' : 'Suma de láminas publicadas'}
          icon={<Scale className="h-5 w-5" />}
          iconBgColor="bg-crop-50 text-crop-700 border border-crop-200/60"
          isLoading={isLoadingFollowup}
        />
        <KpiCard
          title="Días publicados"
          value={publishedDaysLabel}
          unit={typeof followupTotals.publishedDays === 'number' ? 'días' : undefined}
          subtitle="Primera lámina segura de cada día"
          icon={<CalendarCheck className="h-5 w-5" />}
          iconBgColor="bg-emerald-50 text-emerald-700 border border-emerald-200/60"
          isLoading={isLoadingFollowup}
        />
        <KpiCard
          title="Días con riego cargado"
          value={irrigationDaysLabel}
          unit={typeof followupTotals.irrigationDays === 'number' ? 'días' : undefined}
          subtitle="Al menos un riego cargado ese día"
          icon={<ClipboardCheck className="h-5 w-5" />}
          iconBgColor="bg-water-50 text-water-700 border border-water-200/60"
          isLoading={isLoadingFollowup}
        />
      </div>

      {/* Historical balance evolution chart */}
      <div className="overflow-hidden rounded-[30px] border border-slate-900 bg-slate-950 p-6 text-white shadow-soft">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <span className="text-xs uppercase tracking-[0.24em] text-slate-400">Evolución Hídrica Histórica</span>
            <h3 className="text-xl font-bold text-white mt-0.5">
              Curva de Balance Hídrico para el Período Seleccionado
            </h3>
            {latestKcLine ? (
              <p className="mt-1 text-sm text-emerald-200/90">Último día del período: {latestKcLine}</p>
            ) : null}
          </div>
          {isLoadingHistory && (
            <span className="text-xs rounded-full bg-white/10 px-3 py-1 text-slate-300 animate-pulse">
              Cargando historial...
            </span>
          )}
        </div>

        {isLoadingHistory ? (
          <ChartSkeleton height="340px" />
        ) : (
          <div className="rounded-[24px] border border-white/10 bg-[linear-gradient(180deg,rgba(15,23,42,0.8),rgba(2,6,23,0.95))] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
              <div className="flex items-center gap-4">
                <span className="flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-full bg-emerald-500" /> Agua disponible (AU)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-3 w-3 rounded-full bg-amber-500" /> Agua faltante (Dr)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-0.5 w-4 bg-sky-400 border-dashed" /> Umbral antes de estrés (AFD: {selectedLot?.easilyAvailableAFD_mm?.toFixed(0) ?? 40} mm)
                </span>
              </div>
              <span className="text-[11px] text-slate-400">Capacidad total del suelo (TAW) = {selectedLot?.totalAvailableTAW_mm ?? 100} mm</span>
            </div>

            <div className="h-[300px] w-full">
              {selectedLot?.timeline && selectedLot.timeline.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={selectedLot.timeline} margin={{ top: 15, right: 20, left: -10, bottom: 5 }}>
                    <defs>
                      <linearGradient id="auHistoryGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={{ stroke: 'rgba(255,255,255,0.1)' }} tickLine={false} />
                    <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={{ stroke: 'rgba(255,255,255,0.1)' }} tickLine={false} domain={[0, Math.ceil((selectedLot?.totalAvailableTAW_mm || 100) * 1.05)]} unit=" mm" />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const data = payload[0].payload;
                          return (
                            <div className="rounded-2xl border border-slate-700 bg-slate-900/95 p-3.5 text-xs text-white shadow-2xl backdrop-blur-md">
                              <p className="font-bold text-slate-200 border-b border-slate-800 pb-1 mb-2">
                                Fecha: {data.date} ({data.dayLabel})
                              </p>
                              <div className="space-y-1">
                                <p className="text-emerald-400 font-semibold">Agua disponible (AU): {data.au_mm?.toFixed(1)} mm</p>
                                <p className="text-amber-400 font-semibold">Agua faltante (Dr): {data.dr_mm?.toFixed(1)} mm</p>
                                <p className="text-sky-300">Umbral antes de estrés (AFD/RAW): {(data.raw_mm || data.afd_mm)?.toFixed(1)} mm</p>
                                {describeTimelineKc(data) ? (
                                  <p className="text-slate-300">{describeTimelineKc(data)}</p>
                                ) : null}
                                {data.irrigation_mm ? (
                                  <p className="text-cyan-300 font-bold mt-1 bg-cyan-500/20 px-2 py-0.5 rounded">
                                    💧 Riego: +{data.irrigation_mm} mm
                                  </p>
                                ) : null}
                                {data.rain_mm ? (
                                  <p className="text-blue-300 font-bold mt-1 bg-blue-500/20 px-2 py-0.5 rounded">
                                    🌧️ Lluvia: +{data.rain_mm} mm {data.rain_source ? `(${data.rain_source === 'manual' ? 'Manual' : 'Open-Meteo'})` : ''}
                                  </p>
                                ) : null}
                                {(data.under_stress || data.dr_mm > (data.raw_mm || data.afd_mm)) && (
                                  <p className="text-rose-400 font-bold mt-1 bg-rose-500/10 px-2 py-0.5 rounded border border-rose-500/25">
                                    ⚠️ Estrés Hídrico Activo
                                  </p>
                                )}
                              </div>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <ReferenceLine y={selectedLot?.easilyAvailableAFD_mm ?? undefined} stroke="#38bdf8" strokeDasharray="5 5" strokeWidth={2} label={{ value: 'Umbral estrés', fill: '#7dd3fc', fontSize: 10, position: 'insideTopRight' }} />
                    <ReferenceLine y={selectedLot?.totalAvailableTAW_mm ?? undefined} stroke="#94a3b8" strokeDasharray="3 3" strokeWidth={1} label={{ value: 'Capacidad suelo', fill: '#cbd5e1', fontSize: 10, position: 'insideTopLeft' }} />
                    <Area type="monotone" dataKey="au_mm" stroke="#10b981" fill="url(#auHistoryGrad)" strokeWidth={2.5} />
                    <Line type="monotone" dataKey="dr_mm" stroke="#f59e0b" strokeWidth={2.5} dot={{ r: 3, fill: '#f59e0b' }} />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">
                  No hay serie temporal disponible para este rango de fechas.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="w-full overflow-hidden rounded-[28px] border border-slate-200/90 bg-white p-6 shadow-soft">
        <div className="border-b border-slate-100 pb-4 mb-5">
          <h3 className="text-base font-extrabold text-slate-950">Recomendación y riego aplicado</h3>
          <p className="mt-1 text-xs font-medium text-slate-500">
            Una fila por día. La lámina es la primera recomendación segura: un refresh posterior no la pisa. Si no se publicó, recomendado y diferencia quedan en blanco. 0 es una orden de no regar. El estrés desconocido es un día que todavía no está en el historial hídrico.
          </p>
        </div>
        {followupError && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{followupError}</p>}
        {isLoadingFollowup ? (
          <TableSkeleton rows={5} cols={5} />
        ) : followupError ? null : followupDays.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">No hay días de seguimiento para el período seleccionado.</p>
        ) : (
          <div className="max-h-[480px] overflow-auto rounded-2xl border border-slate-200/80">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead className="sticky top-0 bg-slate-50 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Fecha</th>
                  <th className="px-3 py-2.5">Recomendado</th>
                  <th className="px-3 py-2.5">Aplicado</th>
                  <th className="px-3 py-2.5">Diferencia</th>
                  <th className="px-3 py-2.5">Estrés</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {followupDays.map((day) => {
                  const recommended = day.recommended_mm == null ? '' : `${publishedMillimeters(day.recommended_mm)} mm`;
                  const difference = day.recommended_mm == null || day.difference_mm == null ? '' : `${publishedMillimeters(day.difference_mm)} mm`;
                  const stress = stressFollowupLabel(day.under_stress);
                  return (
                    <tr key={day.date} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 font-bold text-slate-900">{formatDate(day.date)}</td>
                      <td className="px-3 py-2.5 font-semibold text-slate-800">{recommended}</td>
                      <td className="px-3 py-2.5 text-slate-700">{appliedFollowupLabel(day)}</td>
                      <td className={`px-3 py-2.5 font-semibold ${day.difference_mm != null && day.difference_mm > 0 ? 'text-amber-700' : 'text-slate-800'}`}>{difference}</td>
                      <td className="px-3 py-2.5">
                        <span className={`inline-block rounded-lg px-2 py-0.5 text-[11px] font-extrabold ${
                          day.under_stress == null
                            ? 'bg-slate-100 text-slate-600'
                            : day.under_stress
                            ? 'bg-rose-50 text-rose-800'
                            : 'bg-emerald-50 text-emerald-800'
                        }`}>{stress}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Event Log Table */}
      <div className="w-full overflow-hidden rounded-[28px] border border-slate-200/90 bg-white p-6 shadow-soft">
        
        {/* Table Title Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 pb-4 mb-5 gap-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-950">
              Registros de Riegos y Lluvias del Período
            </h3>
            <p className="text-xs text-slate-500 font-medium">
              Historial unificado de aplicaciones operativas y eventos climáticos registrados en el lote.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {isLoadingEvents && (
              <span className="text-xs font-semibold text-crop-700 animate-pulse bg-crop-50 px-3 py-1 rounded-xl border border-crop-200">
                Actualizando registros...
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 border border-slate-200">
              {consolidatedEvents.length} eventos
            </span>
          </div>
        </div>

        {/* Mobile: Card Layout (visible < md) */}
        <div className="space-y-3 md:hidden">
          {isLoadingEvents ? (
            <MobileCardsSkeleton count={3} />
          ) : (
            <>
              {paginatedEvents.map((item, idx) => {
                const isRiego = item.type === 'riego';
                const eventDate = new Date(item.applied_at);
                const dateFormatted = eventDate.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
                const timeFormatted = eventDate.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });

                return (
                  <div key={item.id || idx} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-2xs space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        {isRiego ? (
                          <span className="inline-flex items-center gap-1.5 rounded-xl bg-water-50 px-2.5 py-0.5 text-xs font-extrabold text-water-800 border border-water-200/90 shadow-2xs">
                            <Droplets className="h-3.5 w-3.5 text-water-600 shrink-0" />
                            Riego
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-xl bg-sky-50 px-2.5 py-0.5 text-xs font-extrabold text-sky-800 border border-sky-200/90 shadow-2xs">
                            <CloudRain className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                            Lluvia
                          </span>
                        )}
                        {(item.isManual === false || String(item.id).startsWith('mock') || String(item.id).startsWith('climate')) && (
                          <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded-md border border-slate-200/90 bg-slate-100/70 text-slate-500 uppercase tracking-wider">API</span>
                        )}
                      </div>
                      <span className="text-sm font-black text-slate-950">{item.amount_mm.toFixed(1)} <span className="text-xs font-bold text-slate-400">mm</span></span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <p className="text-[10px] text-slate-400 font-bold uppercase">Fecha</p>
                        <p className="font-bold text-slate-900">{dateFormatted} <span className="font-medium text-slate-500">{timeFormatted}</span></p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400 font-bold uppercase">Método</p>
                        <p className="font-bold text-slate-800 truncate">{item.method}</p>
                      </div>
                    </div>
                    {item.notes && (
                      <p className="text-[11px] text-slate-600 font-medium leading-relaxed bg-slate-50 rounded-xl px-3 py-2 border border-slate-100">{item.notes}</p>
                    )}
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-slate-500 font-medium">{item.registered_by}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEvent({
                              type: item.type,
                              id: item.id,
                              date: fieldEventDate(item.applied_at),
                              time: fieldEventTime(item.applied_at),
                              amount_mm: String(item.amount_mm),
                              method: isRiego ? item.method : undefined, notes: item.notes,
                            });
                            setIsEditModalOpen(true);
                          }}
                          className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-slate-900 transition shadow-2xs"
                          aria-label="Editar evento"
                          disabled={!item.isManual}
                          title={item.isManual ? 'Editar milímetros u observaciones' : 'La serie meteorológica no es un registro manual'}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEvent(item.type, item.id)}
                          className="flex h-8 w-8 items-center justify-center rounded-xl border border-rose-200/90 bg-rose-50/60 text-rose-600 hover:bg-rose-100 transition shadow-2xs"
                          aria-label="Eliminar evento"
                          disabled={!item.isManual}
                          title={item.isManual ? 'Eliminar evento del registro' : 'La serie meteorológica no es un registro manual'}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
              {consolidatedEvents.length === 0 && (
                <div className="py-8 text-center text-slate-400 font-medium text-xs rounded-2xl border border-dashed border-slate-200 bg-slate-50">
                  No se encontraron riegos o lluvias registradas para el período seleccionado.
                </div>
              )}
            </>
          )}
        </div>

        {/* Desktop: Table Layout (visible >= md) */}
        <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200/80 bg-white min-w-0 w-full">
          {isLoadingEvents ? (
            <div className="p-4">
              <TableSkeleton rows={4} cols={7} />
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50/80 text-[10px] font-extrabold uppercase tracking-wider text-slate-500 border-b border-slate-200/80 select-none">
                <tr>
                  <th className="px-4 py-2.5 whitespace-nowrap">Fecha y Hora</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Tipo de Evento</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Agua Registrada</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Método / Fuente</th>
                  <th className="px-4 py-2.5 whitespace-nowrap">Registrado Por</th>
                  <th className="px-4 py-2.5">Observaciones</th>
                  <th className="px-4 py-2.5 text-right whitespace-nowrap">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100/90 text-xs">
                {paginatedEvents.map((item, idx) => {
                  const isRiego = item.type === 'riego';
                  const eventDate = new Date(item.applied_at);
                  const dateFormatted = eventDate.toLocaleDateString('es-AR', {
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                  });
                  const timeFormatted = eventDate.toLocaleTimeString('es-AR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <tr key={item.id || idx} className="hover:bg-slate-50/70 transition-colors duration-150">
                      
                      {/* Fecha y Hora */}
                      <td className="px-4 py-2.5">
                        <div className="flex flex-col">
                          <span className="font-bold text-slate-900 text-xs">{dateFormatted}</span>
                          <span className="text-[11px] font-medium text-slate-500 font-sans">{timeFormatted}</span>
                        </div>
                      </td>

                      {/* Tipo de Evento (Professional Badges) */}
                      <td className="px-4 py-2.5">
                        {isRiego ? (
                          <span className="inline-flex items-center gap-1.5 rounded-xl bg-water-50 px-2.5 py-0.5 text-xs font-extrabold text-water-800 border border-water-200/90 shadow-2xs">
                            <Droplets className="h-3.5 w-3.5 text-water-600 shrink-0" />
                            Riego
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-xl bg-sky-50 px-2.5 py-0.5 text-xs font-extrabold text-sky-800 border border-sky-200/90 shadow-2xs">
                            <CloudRain className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                            Lluvia
                          </span>
                        )}
                      </td>

                      {/* Agua Registrada (mm) */}
                      <td className="px-4 py-2.5">
                        <div className="flex items-baseline">
                          <span className="text-sm font-black text-slate-950">{item.amount_mm.toFixed(1)}</span>
                          <span className="text-xs font-bold text-slate-400 ml-1">mm</span>
                        </div>
                      </td>

                      {/* Método / Fuente */}
                      <td className="px-4 py-2.5 font-bold text-slate-800">
                        {item.method}
                      </td>

                      {/* Registrado Por */}
                      <td className="px-4 py-2.5 font-medium text-slate-600">
                        {item.registered_by}
                      </td>

                      {/* Observaciones (Structured & Parsed) */}
                      <td className="px-4 py-2.5 max-w-xs">
                        {item.notes ? (
                          item.notes.includes('NDVI') ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(() => {
                                const isInterpolated = item.notes.includes('interpolado');
                                const ndviPart = item.notes.split('|')[0].trim();
                                
                                return (
                                  <span className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-0.5 text-[11px] font-extrabold shadow-2xs border ${
                                    isInterpolated
                                      ? 'bg-sky-50 text-sky-800 border-sky-200/90'
                                      : 'bg-emerald-50 text-emerald-800 border-emerald-200/90'
                                  }`}>
                                    <Sparkles className={`h-3 w-3 shrink-0 ${isInterpolated ? 'text-sky-600' : 'text-emerald-600'}`} />
                                    {ndviPart}
                                  </span>
                                );
                              })()}
                              {item.notes.split('|')[1] && (
                                <span className="text-xs text-slate-700 font-medium">
                                  {item.notes.split('|').slice(1).join('|').trim()}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-700 font-medium leading-normal">{item.notes}</span>
                          )
                        ) : (
                          <span className="text-slate-400 text-xs italic font-medium">Sin observaciones</span>
                        )}
                      </td>

                      {/* Acciones */}
                      <td className="px-4 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {(item.isManual === false || String(item.id).startsWith('mock') || String(item.id).startsWith('climate') || String(item.id).startsWith('auto')) && (
                            <span className="inline-block text-[9px] font-extrabold px-2 py-0.5 rounded-md border border-slate-200/90 bg-slate-100/70 text-slate-500 uppercase tracking-wider mr-1" title="Obtenido automáticamente por API clima">
                              API
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const parts = item.applied_at.split('T');
                              setEditingEvent({
                                type: item.type,
                                id: item.id,
                                date: parts[0],
                                time: parts[1] ? parts[1].slice(0, 5) : '12:00',
                                amount_mm: String(item.amount_mm),
                                method: isRiego ? item.method : undefined,
                                notes: item.notes,
                              });
                              setIsEditModalOpen(true);
                            }}
                            className="flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-900 transition shadow-2xs"
                            title="Editar milímetros u observaciones"
                            aria-label="Editar evento"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteEvent(item.type, item.id)}
                            className="flex h-8 w-8 items-center justify-center rounded-xl border border-rose-200/90 bg-rose-50/60 text-rose-600 hover:bg-rose-100 hover:text-rose-700 transition shadow-2xs"
                            title="Eliminar evento del registro"
                            aria-label="Eliminar evento"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {consolidatedEvents.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400 font-medium">
                      No se encontraron riegos o lluvias registradas para el período seleccionado.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination Controls Footer */}
        {consolidatedEvents.length > 0 && (
          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-t border-slate-100 pt-4 text-xs text-slate-500">
            <div className="font-medium">
              Mostrando <span className="font-extrabold text-slate-900">{((currentPage - 1) * 5) + 1}</span> a{' '}
              <span className="font-extrabold text-slate-900">{Math.min(currentPage * 5, consolidatedEvents.length)}</span> de{' '}
              <span className="font-extrabold text-slate-900">{consolidatedEvents.length}</span> registros
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 font-extrabold text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="h-4 w-4" />
                Anterior
              </button>

              <span className="px-2 font-bold text-slate-800">
                Página {currentPage} de {totalPages}
              </span>

              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 font-extrabold text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Siguiente
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ==========================================
         UNIFIED MODAL: REGISTRAR EVENTO HÍDRICO (RIEGO / LLUVIA)
         ========================================== */}
      <ModalPortal isOpen={isEventModalOpen} onClose={() => setIsEventModalOpen(false)}>
        <div className="relative w-full max-w-lg rounded-[28px] border border-slate-200 bg-white p-6 shadow-2xl text-slate-900 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <div className={`flex h-10 w-10 items-center justify-center rounded-2xl ${
                  eventForm.type === 'riego' 
                    ? 'bg-water-50 text-water-600 border border-water-200/60' 
                    : 'bg-sky-50 text-sky-600 border border-sky-200/60'
                }`}>
                  {eventForm.type === 'riego' ? <Droplets className="h-5 w-5" /> : <CloudRain className="h-5 w-5" />}
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-950">
                    {eventForm.type === 'riego' ? 'Registrar Evento de Riego' : 'Registrar Lluvia Manual'}
                  </h3>
                  <p className="text-xs text-slate-500">Lote: <strong className="text-slate-800 font-bold">{selectedLot?.name || 'N/A'}</strong></p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setIsEventModalOpen(false)} 
                className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {eventFormSuccess ? (
              <div className="py-10 text-center animate-fade-in">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                  <CheckCircle2 className="h-8 w-8" />
                </div>
                <h4 className="mt-3 text-lg font-bold text-slate-950">
                  ¡{eventForm.type === 'riego' ? 'Riego' : 'Lluvia'} Registrado Exitosamente!
                </h4>
                <p className="mt-1 text-xs text-slate-500">El evento hídrico ha sido guardado en el historial.</p>
              </div>
            ) : (
              <form onSubmit={handleSaveEvent} className="mt-4 space-y-4">
                {/* Event Type Toggle Selector */}
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700">Tipo de Evento Hídrico</label>
                  <div className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1 border border-slate-200/80">
                    <button
                      type="button"
                      onClick={() => setEventForm((prev) => ({ ...prev, type: 'riego' }))}
                      className={`flex items-center justify-center gap-2 rounded-xl py-2 text-xs transition-all duration-150 ${
                        eventForm.type === 'riego'
                          ? 'bg-water-600 text-white font-extrabold shadow-md border border-water-700'
                          : 'text-slate-500 hover:text-slate-800 font-bold border border-transparent'
                      }`}
                    >
                      <Droplets className={`h-4 w-4 ${eventForm.type === 'riego' ? 'text-white' : 'text-water-600'}`} />
                      Riego Aplicado
                    </button>
                    <button
                      type="button"
                      onClick={() => setEventForm((prev) => ({ ...prev, type: 'lluvia' }))}
                      className={`flex items-center justify-center gap-2 rounded-xl py-2 text-xs transition-all duration-150 ${
                        eventForm.type === 'lluvia'
                          ? 'bg-sky-600 text-white font-extrabold shadow-md border border-sky-700'
                          : 'text-slate-500 hover:text-slate-800 font-bold border border-transparent'
                      }`}
                    >
                      <CloudRain className={`h-4 w-4 ${eventForm.type === 'lluvia' ? 'text-white' : 'text-sky-600'}`} />
                      Lluvia Pluviómetro
                    </button>
                  </div>
                </div>

                {/* Date & Time fields with Modern CustomDatePicker */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 mb-1 block">Fecha</label>
                    <CustomDatePicker
                      value={eventForm.date}
                      onChange={(newDate) => setEventForm({ ...eventForm, date: newDate })}
                      placeholder="Seleccionar fecha"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 mb-1 block">Hora</label>
                    <CustomTimePicker
                      value={eventForm.time}
                      onChange={(newTime) => setEventForm({ ...eventForm, time: newTime })}
                      placeholder="Seleccionar hora"
                    />
                  </div>
                </div>

                {/* Amount and Method with Modern CustomSelect */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 mb-1 block">
                      {eventForm.type === 'riego' ? 'Agua aplicada en riego (mm)' : 'Agua caída por lluvia (mm)'}
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        step="0.1"
                        min="0.1"
                        max="300"
                        required
                        value={eventForm.amount_mm}
                        onChange={(e) => setEventForm({ ...eventForm, amount_mm: e.target.value })}
                        className="w-full h-11 rounded-2xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-950 outline-none focus:border-crop-500 focus:ring-2 focus:ring-crop-500/20 shadow-sm"
                      />
                      <span className="absolute right-3.5 top-3 text-xs font-bold text-slate-400">mm</span>
                    </div>
                  </div>

                  {eventForm.type === 'riego' ? (
                    <div>
                      <label className="text-xs font-bold text-slate-700 mb-1 block">Método / Equipo</label>
                      <CustomSelect
                        options={[
                          { value: 'Pivote Central', label: 'Pivote Central' },
                          { value: 'Goteo', label: 'Goteo Subterráneo' },
                          { value: 'Aspersión', label: 'Aspersión Fija' },
                          { value: 'Cañón Enrollador', label: 'Cañón Enrollador' },
                        ]}
                        value={eventForm.method}
                        onChange={(method) => setEventForm({ ...eventForm, method })}
                        icon={<Droplets className="h-3.5 w-3.5 text-water-600" />}
                        placeholder="Seleccionar Método"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="text-xs font-bold text-slate-700 mb-1 block">Fuente de Medición</label>
                      <input
                        type="text"
                        disabled
                        value="Pluviómetro Manual Campo"
                        className="w-full h-11 rounded-2xl border border-slate-200 bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-500 outline-none"
                      />
                    </div>
                  )}
                </div>

                {/* Notes */}
                <div>
                  <label className="text-xs font-bold text-slate-700 mb-1 block">Observaciones</label>
                  <textarea
                    rows={2}
                    value={eventForm.notes}
                    onChange={(e) => setEventForm({ ...eventForm, notes: e.target.value })}
                    className="w-full rounded-2xl border border-slate-200 bg-white p-3 text-xs text-slate-900 outline-none focus:border-crop-500 focus:ring-2 focus:ring-crop-500/20 font-medium shadow-sm"
                    placeholder="Detalles adicionales sobre la condición o mediciones..."
                  />
                </div>

                {/* Footer Buttons */}
                <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                  <button 
                    type="button" 
                    disabled={isSubmittingEvent} 
                    onClick={() => setIsEventModalOpen(false)} 
                    className="rounded-xl px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 transition"
                  >
                    Cancelar
                  </button>
                  <button 
                    type="submit" 
                    disabled={isSubmittingEvent} 
                    className="rounded-xl bg-slate-950 hover:bg-slate-850 px-5 py-2 text-xs font-bold text-white shadow-md transition disabled:opacity-50"
                  >
                    {isSubmittingEvent ? 'Guardando...' : 'Guardar Evento'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </ModalPortal>

      {/* ==========================================
         MODAL 3: EDITAR EVENTO (RIEGO O LLUVIA)
         ========================================== */}
      <ModalPortal isOpen={isEditModalOpen && Boolean(editingEvent)} onClose={() => { setIsEditModalOpen(false); setEditingEvent(null); }}>
        {editingEvent && (
          <div className="relative w-full max-w-lg rounded-[28px] border border-slate-200 bg-white p-6 shadow-2xl text-slate-900 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <div className={`flex h-10 w-10 items-center justify-center rounded-2xl ${
                  editingEvent.type === 'riego'
                    ? 'bg-water-50 text-water-600 border border-water-200/60'
                    : 'bg-sky-50 text-sky-600 border border-sky-200/60'
                }`}>
                  {editingEvent.type === 'riego' ? <Droplets className="h-5 w-5" /> : <CloudRain className="h-5 w-5" />}
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-950">Editar Registro Hídrico</h3>
                  <p className="text-xs text-slate-500">Modificando evento de {editingEvent.type}</p>
                </div>
              </div>
              <button type="button" onClick={() => { setIsEditModalOpen(false); setEditingEvent(null); }} className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition">
                <X className="h-5 w-5" />
              </button>
            </div>

            {editFormSuccess ? (
              <div className="py-10 text-center animate-fade-in">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                  <CheckCircle2 className="h-8 w-8" />
                </div>
                <h4 className="mt-3 text-lg font-bold text-slate-950">¡Registro Actualizado!</h4>
                <p className="mt-1 text-xs text-slate-500">Los cambios han sido guardados en el historial.</p>
              </div>
            ) : (
              <form onSubmit={handleUpdateEvent} className="mt-4 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 mb-1 block">Fecha</label>
                    <CustomDatePicker
                      value={editingEvent.date}
                      onChange={(newDate) => setEditingEvent({ ...editingEvent, date: newDate })}
                      placeholder="Seleccionar fecha"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 mb-1 block">Hora</label>
                    <CustomTimePicker
                      value={editingEvent.time}
                      onChange={(newTime) => setEditingEvent({ ...editingEvent, time: newTime })}
                      placeholder="Seleccionar hora"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 mb-1 block">Agua registrada (mm)</label>
                    <div className="relative">
                      <input
                        type="number"
                        step="0.1"
                        min="0.1"
                        required
                        value={editingEvent.amount_mm}
                        onChange={(e) => setEditingEvent({ ...editingEvent, amount_mm: e.target.value })}
                        className="w-full h-11 rounded-2xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-950 outline-none focus:border-crop-500 focus:ring-2 focus:ring-crop-500/20 shadow-sm"
                      />
                      <span className="absolute right-3.5 top-3 text-xs font-bold text-slate-400">mm</span>
                    </div>
                  </div>
                  {editingEvent.type === 'riego' && (
                    <div>
                      <label className="text-xs font-bold text-slate-700 mb-1 block">Método / Equipo</label>
                      <CustomSelect
                        options={[
                          { value: 'Pivote Central', label: 'Pivote Central' },
                          { value: 'Goteo', label: 'Goteo Subterráneo' },
                          { value: 'Aspersión', label: 'Aspersión Fija' },
                          { value: 'Cañón Enrollador', label: 'Cañón Enrollador' },
                        ]}
                        value={editingEvent.method || 'Pivote Central'}
                        onChange={(method) => setEditingEvent({ ...editingEvent, method })}
                        icon={<Droplets className="h-3.5 w-3.5 text-water-600" />}
                        placeholder="Seleccionar Método"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 mb-1 block">Observaciones</label>
                  <textarea
                    rows={2}
                    value={editingEvent.notes}
                    onChange={(e) => setEditingEvent({ ...editingEvent, notes: e.target.value })}
                    className="w-full rounded-2xl border border-slate-200 bg-white p-3 text-xs text-slate-900 font-medium outline-none focus:border-crop-500 focus:ring-2 focus:ring-crop-500/20 shadow-sm"
                  />
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                  <button type="button" disabled={isSubmittingEdit} onClick={() => { setIsEditModalOpen(false); setEditingEvent(null); }} className="rounded-xl px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 transition">
                    Cancelar
                  </button>
                  <button type="submit" disabled={isSubmittingEdit} className="rounded-xl bg-slate-950 hover:bg-slate-850 px-5 py-2 text-xs font-bold text-white shadow-md transition disabled:opacity-50">
                    {isSubmittingEdit ? 'Guardando...' : 'Guardar Cambios'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </ModalPortal>

      {/* Custom Alert / Confirmation Dialog */}
      <CustomDialog
        isOpen={dialogState.isOpen}
        onClose={() => setDialogState((prev) => ({ ...prev, isOpen: false }))}
        title={dialogState.title}
        description={dialogState.description}
        variant={dialogState.variant}
        isConfirm={dialogState.isConfirm}
        confirmText={dialogState.confirmText}
        onConfirm={dialogState.onConfirm}
      />
    </div>
  );
}
