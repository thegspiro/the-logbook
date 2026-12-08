/**
 * The form a station is described with, and the payload built from it. A
 * station is only ever written by an update (it is created by name through
 * the station list first), so a cleared field is sent as null (CLAUDE.md
 * pitfall #1) and every name over time is sent, so a removed one is removed.
 */
import { blankToNull } from '../../../utils/formValues';
import type { DatePrecision, StationFate, StationFullView, StationNameWrite, StationUpdate } from '../types';

export interface StationForm {
  name: string;
  number: string;
  address: string;
  opened_date: string | null;
  opened_precision: DatePrecision;
  opened_circa: boolean;
  closed_date: string | null;
  closed_precision: DatePrecision;
  closed_circa: boolean;
  fate: StationFate;
  current_use: string;
  description: string;
  research_notes: string;
  source_id: string;
  names: StationNameWrite[];
}

export const EMPTY_STATION_FORM: StationForm = {
  name: '',
  number: '',
  address: '',
  opened_date: null,
  opened_precision: 'year',
  opened_circa: false,
  closed_date: null,
  closed_precision: 'year',
  closed_circa: false,
  fate: 'unknown',
  current_use: '',
  description: '',
  research_notes: '',
  source_id: '',
  names: [],
};

export const blankStationName = (): StationNameWrite => ({
  name: '',
  number: null,
  start_date: null,
  start_precision: 'year',
  start_circa: false,
  end_date: null,
  end_precision: 'year',
  end_circa: false,
});

/** A name left blank is an unfinished row and is not sent. */
const names = (form: StationForm): StationNameWrite[] =>
  form.names.filter((n) => n.name.trim()).map((n) => ({ ...n, name: n.name.trim(), number: n.number?.trim() || null }));

export const stationForUpdate = (form: StationForm): StationUpdate => ({
  name: form.name.trim(),
  number: blankToNull(form.number),
  address: blankToNull(form.address),
  opened_date: form.opened_date,
  opened_precision: form.opened_precision,
  opened_circa: form.opened_circa,
  closed_date: form.closed_date,
  closed_precision: form.closed_precision,
  closed_circa: form.closed_circa,
  fate: form.fate,
  current_use: blankToNull(form.current_use),
  description: blankToNull(form.description),
  research_notes: blankToNull(form.research_notes),
  source_id: form.source_id || null,
  names: names(form),
});

const text = (value: string | null) => value ?? '';

/** The edit form, filled from a station as the server sent it. */
export const stationFormFrom = (item: StationFullView): StationForm => ({
  name: item.name,
  number: text(item.number),
  address: text(item.address),
  opened_date: item.opened_date,
  opened_precision: item.opened_precision,
  opened_circa: item.opened_circa,
  closed_date: item.closed_date,
  closed_precision: item.closed_precision,
  closed_circa: item.closed_circa,
  fate: item.fate,
  current_use: text(item.current_use),
  description: text(item.description),
  research_notes: text(item.research_notes),
  source_id: text(item.source_id),
  names: item.names.map((n) => ({
    name: n.name,
    number: n.number,
    start_date: n.start_date,
    start_precision: n.start_precision,
    start_circa: n.start_circa,
    end_date: n.end_date,
    end_precision: n.end_precision,
    end_circa: n.end_circa,
  })),
});
