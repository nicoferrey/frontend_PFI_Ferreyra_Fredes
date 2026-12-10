const KC_SOURCE_LABELS: Record<string, string> = {
  PHENOLOGICAL_STAGE: 'Etapa cargada',
  DAYS_FROM_EMERGENCE: 'Fecha de emergencia',
  DAYS_FROM_SOWING: 'Fecha de siembra',
  NDVI: 'NDVI',
  PHENOLOGY: 'Calendario mensual',
};

const KC_STAGE_LABELS: Record<string, string> = {
  inicial: 'Inicial',
  desarrollo: 'Desarrollo',
  media: 'Media',
  maduracion: 'Maduración',
};

export interface KcReading {
  kc?: number | null;
  kcSource?: string | null;
  cycleDay?: number | null;
  kcStage?: string | null;
  kcStageInferred?: string | null;
}

export function kcSourceLabel(source?: string | null): string | null {
  if (!source) return null;
  return KC_SOURCE_LABELS[source] || source;
}

export function kcStageLabel(stage?: string | null): string | null {
  if (!stage) return null;
  return KC_STAGE_LABELS[stage] || stage;
}

export function describeKcContext(reading: KcReading): string | null {
  const source = kcSourceLabel(reading.kcSource);
  const stage = kcStageLabel(reading.kcStage);
  const inferred = kcStageLabel(reading.kcStageInferred);
  const parts: string[] = [];
  if (source) parts.push(source);
  if (typeof reading.cycleDay === 'number' && Number.isFinite(reading.cycleDay)) {
    parts.push(`día ${reading.cycleDay}`);
  }
  if (stage) parts.push(stage);
  if (inferred && inferred !== stage) parts.push(`la fecha daría ${inferred}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** One line for the ficha and the history tooltip. Null when the day has no Kc. */
export function describeKc(reading: KcReading): string | null {
  if (typeof reading.kc !== 'number' || !Number.isFinite(reading.kc)) return null;
  const context = describeKcContext(reading);
  const value = `Kc ${reading.kc.toFixed(2)}`;
  return context ? `${value} · ${context}` : value;
}

export function describeTimelineKc(day: {
  kc?: number | null;
  kc_source?: string | null;
  cycle_day?: number | null;
  kc_stage?: string | null;
  kc_stage_inferred?: string | null;
}): string | null {
  return describeKc({
    kc: day.kc,
    kcSource: day.kc_source,
    cycleDay: day.cycle_day,
    kcStage: day.kc_stage,
    kcStageInferred: day.kc_stage_inferred,
  });
}
