/**
 * Static preset data for the Equipment Check Template Builder.
 *
 * Extracted to keep the builder component focused on UI logic while these
 * ~570 lines of fire-service domain constants live in their own module.
 */

import type { CheckType } from '@/modules/inventory/types/equipmentCheck';

// ============================================================================
// Check-type metadata
// ============================================================================

// What the admin picks from. Five answer shapes, then the two structural rows.
// The order is the design's: level, function, count, expiry, presence.
export const CHECK_TYPES = [
  { value: 'level', label: 'Level' },
  { value: 'function', label: 'Function' },
  { value: 'count', label: 'Count' },
  { value: 'expiry', label: 'Expiry' },
  { value: 'presence', label: 'Present' },
  { value: 'text', label: 'Statement' },
  { value: 'header', label: 'Section Header' },
] as const;

export const CHECK_TYPE_HELP: Record<string, string> = {
  level:
    'A reading against a threshold — O2, fuel, coolant, battery volts. The number is kept, so the trend over shifts stays visible. Under the threshold fails the item and opens a swap task.',
  function:
    'Something switched on and watched — suction, lights and siren, radio, monitor. Write the test on the item so two people run it the same way. A fail always takes a note and a photo, neither of which blocks the walk.',
  count:
    'A par level to match. One tap confirms par; the stepper is for when it does not. Short of par becomes a restock line, not a failure.',
  expiry:
    'A date already on record, shown and confirmed rather than retyped, so the check is a glance at the vial. Inside the pull window the line stays amber on every shift until it is replaced. A line not linked to inventory needs its date before the checklist can be published, and the crew records the new date when they put in a replacement.',
  presence:
    'Whether the thing is aboard at all — a spare bottle, wheel chocks, the map book. The crew answers Present or Absent. Absent fails the line and needs no note: missing explains itself.',
  text: 'Read-only statement or instruction. Displayed as informational text — no action required from the member.',
  header: 'Visual section divider to group items. Not a checkable item — just a label to help members navigate.',
};

/**
 * One-line versions of CHECK_TYPE_HELP for the phone item editor, where the
 * full paragraph pushed every field below it off the first screen.
 */
export const CHECK_TYPE_SUMMARY: Record<string, string> = {
  level: 'A reading; under the threshold fails and opens a swap.',
  function: 'Switched on and watched; a fail takes a note and a photo.',
  count: 'A par level to match; short of par is a restock, below Min to Pass fails.',
  expiry: 'A date on record, confirmed at a glance.',
  presence: 'Present or absent; absent fails without a note.',
  text: 'A read-only statement; nothing to answer.',
  header: 'A section divider; not a checkable item.',
};

export const LEVEL_UNIT_PRESETS = ['psi', '%', 'gallons', 'liters', 'inches', 'feet', 'bar', 'mmHg', 'quarts'] as const;

/**
 * What a count position counts in. A partial pack is counted in the smaller
 * unit (12 each rather than half a box), which keeps every quantity whole;
 * a department may type its own label instead.
 */
export const COUNT_UNIT_PRESETS = ['each', 'rolls', 'boxes', 'pairs', 'packs', 'bottles'] as const;

// ============================================================================
// Positions & apparatus types
// ============================================================================

/**
 * Seat tokens a checklist can be limited to — the stored shift seat
 * vocabulary (`ShiftPosition`), shown through `POSITION_LABELS` so the chip
 * reads as the seat does on the schedule ("EMT", not "Ems"). Paramedic was
 * missing, so a checklist could not be limited to the medic seat.
 */
export const POSITIONS = [
  'officer',
  'driver',
  'firefighter',
  'ems',
  'paramedic',
  'captain',
  'lieutenant',
  'probationary',
  'volunteer',
] as const;

/**
 * Apparatus type codes a checklist can be written for, in the backend's own
 * vocabulary (`DefaultApparatusType` in app/models/apparatus.py), which is also
 * every type the basic-apparatus screen offers. A type-level checklist matches
 * a vehicle by this exact code, so the list must be the stored one: it used to
 * offer "tower" and "chief", which no vehicle can carry, and omit quint, squad,
 * command and the rest, which a department could not write a checklist for.
 */
export const APPARATUS_TYPES = [
  'engine',
  'ladder',
  'quint',
  'rescue',
  'ambulance',
  'squad',
  'tanker',
  'brush',
  'hazmat',
  'command',
  'utility',
  'boat',
  'atv',
  'staff',
  'reserve',
  'other',
] as const;

const APPARATUS_TYPE_LABELS: Record<string, string> = {
  engine: 'Engine',
  ladder: 'Ladder / Aerial',
  quint: 'Quint',
  rescue: 'Rescue',
  ambulance: 'Ambulance',
  squad: 'Squad',
  tanker: 'Tanker / Tender',
  brush: 'Brush / Wildland',
  hazmat: 'HazMat',
  command: 'Command',
  utility: 'Utility',
  boat: 'Boat',
  atv: 'ATV / UTV',
  staff: 'Staff vehicle',
  reserve: 'Reserve',
  other: 'Other',
};

export function apparatusTypeLabel(code: string): string {
  return APPARATUS_TYPE_LABELS[code] ?? code.charAt(0).toUpperCase() + code.slice(1).replace(/_/g, ' ');
}

/**
 * The type choices for one department: the standard codes, then any custom
 * type its own vehicles carry, then the value already saved on the checklist
 * being edited — kept even when it is no longer offered (an older checklist
 * written for "tower"), so opening it does not silently blank the field.
 */
export function apparatusTypeOptions(
  fleetTypes: readonly string[],
  currentType: string
): { value: string; label: string }[] {
  const codes: string[] = [...APPARATUS_TYPES];
  for (const code of [...fleetTypes, currentType]) {
    if (code && !codes.includes(code)) codes.push(code);
  }
  return codes.map((value) => ({ value, label: apparatusTypeLabel(value) }));
}

// ============================================================================
// Vehicle presets — pre-built compartment templates by apparatus type
// ============================================================================

/**
 * One line in a preset checklist.
 *
 * `description` is the test written on the item — "Run 10 seconds · must pull
 * 300 mmHg". A Function item without one asks the crew to judge "does it work"
 * with no shared definition of works, which is how two people run the same
 * check two ways.
 */
export interface PresetItem {
  name: string;
  checkType: CheckType;
  description?: string;
}

export interface VehiclePreset {
  label: string;
  compartments: { name: string; items: PresetItem[] }[];
}

export const VEHICLE_PRESETS: Record<string, VehiclePreset> = {
  engine: {
    label: 'Engine / Pumper',
    compartments: [
      {
        name: 'Cab & Exterior',
        items: [
          {
            name: 'Lights & emergency warning system',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Siren', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Horn', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Mirrors', checkType: 'function', description: 'Confirm they are clean, secure and adjusted.' },
          {
            name: 'Windshield wipers / washer',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          {
            name: 'Tire condition & pressure',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Body damage / fluid leaks',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
        ],
      },
      {
        name: 'Engine Compartment',
        items: [
          { name: 'Oil level', checkType: 'level' },
          { name: 'Coolant level', checkType: 'level' },
          { name: 'Power steering fluid', checkType: 'level' },
          {
            name: 'Belts & hoses condition',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Battery condition & connections',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
        ],
      },
      {
        name: 'Pump Panel',
        items: [
          { name: 'Pump engages properly', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Gauges operational', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Primer works', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Pump panel lights', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Drain valves closed', checkType: 'function', description: 'Confirm the item passes inspection.' },
          { name: 'Tank water level', checkType: 'level' },
        ],
      },
      {
        name: 'Brakes & Drivetrain',
        items: [
          {
            name: 'Service brakes',
            checkType: 'function',
            description: 'Press the pedal and confirm the brakes hold.',
          },
          { name: 'Parking brake', checkType: 'function', description: 'Set it and confirm it holds.' },
          {
            name: 'Transmission (all gears)',
            checkType: 'function',
            description: 'Shift through each gear and confirm it engages.',
          },
          {
            name: 'Steering responsiveness',
            checkType: 'function',
            description: 'Turn the wheel both ways and confirm it responds.',
          },
        ],
      },
      {
        name: 'Safety & Cab Interior',
        items: [
          {
            name: 'Seat belts',
            checkType: 'function',
            description: 'Pull each one out and confirm it locks and latches.',
          },
          { name: 'SCBA mounted & secured', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'Radio(s) operational', checkType: 'function', description: 'Switch it on and confirm it works.' },
          {
            name: 'MDT / computer operational',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Cab clean & organized', checkType: 'function', description: 'Confirm the item passes inspection.' },
        ],
      },
    ],
  },
  ladder: {
    label: 'Ladder / Tower',
    compartments: [
      {
        name: 'Cab & Exterior',
        items: [
          {
            name: 'Lights & emergency warning system',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Siren', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Horn', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Mirrors', checkType: 'function', description: 'Confirm they are clean, secure and adjusted.' },
          {
            name: 'Tire condition & pressure',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Body damage / fluid leaks',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
        ],
      },
      {
        name: 'Engine Compartment',
        items: [
          { name: 'Oil level', checkType: 'level' },
          { name: 'Coolant level', checkType: 'level' },
          {
            name: 'Belts & hoses condition',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          { name: 'Battery condition', checkType: 'function', description: 'Confirm the item passes inspection.' },
        ],
      },
      {
        name: 'Aerial Device',
        items: [
          {
            name: 'Aerial extends & retracts',
            checkType: 'function',
            description: 'Extend and retract it and confirm it works.',
          },
          { name: 'Aerial rotation', checkType: 'function', description: 'Rotate it both ways and confirm it works.' },
          {
            name: 'Outriggers / stabilizers deploy',
            checkType: 'function',
            description: 'Extend and retract them and confirm they work.',
          },
          { name: 'Aerial hydraulic fluid level', checkType: 'level' },
          {
            name: 'Aerial lights / spotlight',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Rungs & rail condition', checkType: 'function', description: 'Confirm the item passes inspection.' },
        ],
      },
      {
        name: 'Brakes & Drivetrain',
        items: [
          {
            name: 'Service brakes',
            checkType: 'function',
            description: 'Press the pedal and confirm the brakes hold.',
          },
          { name: 'Parking brake', checkType: 'function', description: 'Set it and confirm it holds.' },
          {
            name: 'Transmission',
            checkType: 'function',
            description: 'Shift through each gear and confirm it engages.',
          },
          {
            name: 'Steering responsiveness',
            checkType: 'function',
            description: 'Turn the wheel both ways and confirm it responds.',
          },
        ],
      },
    ],
  },
  ambulance: {
    label: 'Ambulance / Rescue',
    compartments: [
      {
        name: 'Cab & Exterior',
        items: [
          {
            name: 'Lights & emergency warning system',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Siren', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Horn', checkType: 'function', description: 'Switch it on and confirm it works.' },
          {
            name: 'Tire condition & pressure',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Body damage / fluid leaks',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
        ],
      },
      {
        name: 'Engine Compartment',
        items: [
          { name: 'Oil level', checkType: 'level' },
          { name: 'Coolant level', checkType: 'level' },
          { name: 'Battery condition', checkType: 'function', description: 'Confirm the item passes inspection.' },
        ],
      },
      {
        name: 'Patient Compartment',
        items: [
          {
            name: 'Stretcher locks & operation',
            checkType: 'function',
            description: 'Raise, lower and lock it, and confirm it holds.',
          },
          { name: 'O2 system / regulators', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Suction unit', checkType: 'function', description: 'Switch it on and confirm it works.' },
          {
            name: 'Climate control (heat/AC)',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          {
            name: 'Patient compartment lights',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Sharps container level', checkType: 'function', description: 'Confirm the item passes inspection.' },
          {
            name: 'Compartment clean & sanitized',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
        ],
      },
      {
        name: 'Brakes & Drivetrain',
        items: [
          {
            name: 'Service brakes',
            checkType: 'function',
            description: 'Press the pedal and confirm the brakes hold.',
          },
          { name: 'Parking brake', checkType: 'function', description: 'Set it and confirm it holds.' },
          {
            name: 'Transmission',
            checkType: 'function',
            description: 'Shift through each gear and confirm it engages.',
          },
          {
            name: 'Steering responsiveness',
            checkType: 'function',
            description: 'Turn the wheel both ways and confirm it responds.',
          },
        ],
      },
    ],
  },
  tanker: {
    label: 'Tanker / Water Tender',
    compartments: [
      {
        name: 'Cab & Exterior',
        items: [
          {
            name: 'Lights & emergency warning system',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Siren / horn', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Mirrors', checkType: 'function', description: 'Confirm they are clean, secure and adjusted.' },
          {
            name: 'Tire condition & pressure',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Body damage / fluid leaks',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
        ],
      },
      {
        name: 'Engine Compartment',
        items: [
          { name: 'Oil level', checkType: 'level' },
          { name: 'Coolant level', checkType: 'level' },
          { name: 'Battery condition', checkType: 'function', description: 'Confirm the item passes inspection.' },
          {
            name: 'Belts & hoses condition',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
        ],
      },
      {
        name: 'Water Tank & Pump',
        items: [
          { name: 'Tank water level', checkType: 'level' },
          { name: 'Pump engages properly', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Pump gauges operational', checkType: 'function', description: 'Switch it on and confirm it works.' },
          {
            name: 'Dump valves / portable tank connections',
            checkType: 'function',
            description: 'Open and close them and confirm they work.',
          },
          { name: 'Foam concentrate level', checkType: 'level' },
          {
            name: 'Drain & fill valves closed',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Hose connections & fittings',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
        ],
      },
      {
        name: 'Brakes & Drivetrain',
        items: [
          {
            name: 'Service brakes',
            checkType: 'function',
            description: 'Press the pedal and confirm the brakes hold.',
          },
          { name: 'Parking brake', checkType: 'function', description: 'Set it and confirm it holds.' },
          {
            name: 'Transmission (all gears)',
            checkType: 'function',
            description: 'Shift through each gear and confirm it engages.',
          },
          {
            name: 'Steering responsiveness',
            checkType: 'function',
            description: 'Turn the wheel both ways and confirm it responds.',
          },
        ],
      },
    ],
  },
  rescue: {
    label: 'Rescue / Heavy Rescue',
    compartments: [
      {
        name: 'Cab & Exterior',
        items: [
          {
            name: 'Lights & emergency warning system',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Siren / horn', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Mirrors', checkType: 'function', description: 'Confirm they are clean, secure and adjusted.' },
          {
            name: 'Tire condition & pressure',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Body damage / fluid leaks',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Scene lighting / light tower',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
        ],
      },
      {
        name: 'Engine Compartment',
        items: [
          { name: 'Oil level', checkType: 'level' },
          { name: 'Coolant level', checkType: 'level' },
          { name: 'Battery condition', checkType: 'function', description: 'Confirm the item passes inspection.' },
        ],
      },
      {
        name: 'Extrication Equipment',
        items: [
          { name: 'Hydraulic spreaders', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Hydraulic cutters', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Hydraulic rams', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Hydraulic power unit oil level', checkType: 'level' },
          {
            name: 'Hydraulic hoses & fittings',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          { name: 'Cribbing blocks', checkType: 'count' },
          {
            name: 'Step chocks / stabilization struts',
            checkType: 'presence',
            description: 'Confirm the item is in place.',
          },
          {
            name: 'Hand tools (pry bars, axes, etc.)',
            checkType: 'presence',
            description: 'Confirm the item is in place.',
          },
        ],
      },
      {
        name: 'Power Tools & Equipment',
        items: [
          { name: 'Generator starts & runs', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Generator fuel level', checkType: 'level' },
          {
            name: 'Reciprocating / circular saw',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Ventilation fan (PPV)', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Air bags / lifting equipment', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'Rope & rigging gear', checkType: 'presence', description: 'Confirm the item is in place.' },
        ],
      },
      {
        name: 'Brakes & Drivetrain',
        items: [
          {
            name: 'Service brakes',
            checkType: 'function',
            description: 'Press the pedal and confirm the brakes hold.',
          },
          { name: 'Parking brake', checkType: 'function', description: 'Set it and confirm it holds.' },
          {
            name: 'Transmission',
            checkType: 'function',
            description: 'Shift through each gear and confirm it engages.',
          },
          {
            name: 'Steering responsiveness',
            checkType: 'function',
            description: 'Turn the wheel both ways and confirm it responds.',
          },
        ],
      },
    ],
  },
  brush: {
    label: 'Brush / Wildland',
    compartments: [
      {
        name: 'Cab & Exterior',
        items: [
          {
            name: 'Lights & emergency warning system',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Siren / horn', checkType: 'function', description: 'Switch it on and confirm it works.' },
          {
            name: 'Tire condition & pressure',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Body / skid plate damage',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          { name: '4WD / AWD engagement', checkType: 'function', description: 'Engage it and confirm it works.' },
        ],
      },
      {
        name: 'Engine Compartment',
        items: [
          { name: 'Oil level', checkType: 'level' },
          { name: 'Coolant level', checkType: 'level' },
          { name: 'Battery condition', checkType: 'function', description: 'Confirm the item passes inspection.' },
        ],
      },
      {
        name: 'Water Tank & Pump',
        items: [
          { name: 'Tank water level', checkType: 'level' },
          { name: 'Pump engages / prime', checkType: 'function', description: 'Switch it on and confirm it works.' },
          {
            name: 'Booster reel hose condition',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Nozzle(s) present & operational',
            checkType: 'presence',
            description: 'Confirm the item is in place.',
          },
          {
            name: 'Foam system (if equipped)',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
        ],
      },
      {
        name: 'Wildland Equipment',
        items: [
          { name: 'Hand tools (Pulaski, McLeod, shovel)', checkType: 'count' },
          { name: 'Drip torches', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'Fire shelters', checkType: 'count' },
          { name: 'Portable radio(s)', checkType: 'count' },
          { name: 'Chain saw & fuel', checkType: 'function', description: 'Switch it on and confirm it works.' },
        ],
      },
    ],
  },
  boat: {
    label: 'Boat / Watercraft',
    compartments: [
      {
        name: 'Hull & Exterior',
        items: [
          {
            name: 'Hull integrity / damage',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          { name: 'Navigation lights', checkType: 'function', description: 'Switch it on and confirm it works.' },
          {
            name: 'Emergency strobe / blue light',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          {
            name: 'Trailer lights & tongue hitch',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Drain plug installed', checkType: 'presence', description: 'Confirm the item is in place.' },
        ],
      },
      {
        name: 'Engine & Motor',
        items: [
          { name: 'Engine oil level', checkType: 'level' },
          { name: 'Fuel level', checkType: 'level' },
          { name: 'Engine starts & runs', checkType: 'function', description: 'Switch it on and confirm it works.' },
          {
            name: 'Steering & throttle response',
            checkType: 'function',
            description: 'Work both and confirm they respond.',
          },
          { name: 'Kill switch / lanyard', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'Propeller condition', checkType: 'function', description: 'Confirm the item passes inspection.' },
        ],
      },
      {
        name: 'Safety Equipment',
        items: [
          { name: 'PFDs / life jackets', checkType: 'count' },
          { name: 'Throw bag / ring buoy', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'First aid kit', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'Fire extinguisher', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'Anchor & line', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'Paddle / oar', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'VHF marine radio', checkType: 'function', description: 'Switch it on and confirm it works.' },
        ],
      },
    ],
  },
  utility: {
    label: 'Utility / Command',
    compartments: [
      {
        name: 'Cab & Exterior',
        items: [
          {
            name: 'Lights & emergency warning system',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Siren / horn', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Mirrors', checkType: 'function', description: 'Confirm they are clean, secure and adjusted.' },
          {
            name: 'Tire condition & pressure',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Body damage / fluid leaks',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
        ],
      },
      {
        name: 'Engine Compartment',
        items: [
          { name: 'Oil level', checkType: 'level' },
          { name: 'Coolant level', checkType: 'level' },
          { name: 'Battery condition', checkType: 'function', description: 'Confirm the item passes inspection.' },
        ],
      },
      {
        name: 'Command & Communication',
        items: [
          { name: 'Mobile radio(s)', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'MDT / laptop & charger', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Accountability system / tags', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'Command board / ICS forms', checkType: 'presence', description: 'Confirm the item is in place.' },
          { name: 'Vest (IC, Safety, etc.)', checkType: 'presence', description: 'Confirm the item is in place.' },
        ],
      },
      {
        name: 'Brakes & Drivetrain',
        items: [
          {
            name: 'Service brakes',
            checkType: 'function',
            description: 'Press the pedal and confirm the brakes hold.',
          },
          { name: 'Parking brake', checkType: 'function', description: 'Set it and confirm it holds.' },
          {
            name: 'Transmission',
            checkType: 'function',
            description: 'Shift through each gear and confirm it engages.',
          },
          {
            name: 'Steering responsiveness',
            checkType: 'function',
            description: 'Turn the wheel both ways and confirm it responds.',
          },
        ],
      },
    ],
  },
  generic: {
    label: 'Generic Vehicle',
    compartments: [
      {
        name: 'Cab & Exterior',
        items: [
          {
            name: 'Lights & emergency warning system',
            checkType: 'function',
            description: 'Switch it on and confirm it works.',
          },
          { name: 'Siren / horn', checkType: 'function', description: 'Switch it on and confirm it works.' },
          { name: 'Mirrors', checkType: 'function', description: 'Confirm they are clean, secure and adjusted.' },
          {
            name: 'Tire condition & pressure',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
          {
            name: 'Body damage / fluid leaks',
            checkType: 'function',
            description: 'Confirm the item passes inspection.',
          },
        ],
      },
      {
        name: 'Engine Compartment',
        items: [
          { name: 'Oil level', checkType: 'level' },
          { name: 'Coolant level', checkType: 'level' },
          { name: 'Battery condition', checkType: 'function', description: 'Confirm the item passes inspection.' },
        ],
      },
      {
        name: 'Brakes & Drivetrain',
        items: [
          {
            name: 'Service brakes',
            checkType: 'function',
            description: 'Press the pedal and confirm the brakes hold.',
          },
          { name: 'Parking brake', checkType: 'function', description: 'Set it and confirm it holds.' },
          {
            name: 'Transmission',
            checkType: 'function',
            description: 'Shift through each gear and confirm it engages.',
          },
          {
            name: 'Steering responsiveness',
            checkType: 'function',
            description: 'Turn the wheel both ways and confirm it responds.',
          },
        ],
      },
    ],
  },
};

// ============================================================================
// Equipment kit presets — quick-add groups of related items
// ============================================================================

export interface EquipmentPreset {
  label: string;
  items: PresetItem[];
}

export const EQUIPMENT_PRESETS: Record<string, EquipmentPreset> = {
  scba: {
    label: 'SCBA Kit',
    items: [
      { name: 'SCBA pack & harness', checkType: 'function', description: 'Switch it on and confirm it works.' },
      { name: 'SCBA mask (face piece)', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'SCBA cylinder pressure', checkType: 'level' },
      { name: 'SCBA regulator', checkType: 'function', description: 'Switch it on and confirm it works.' },
      { name: 'PASS device activates', checkType: 'function', description: 'Switch it on and confirm it works.' },
      { name: 'Spare SCBA cylinder', checkType: 'presence', description: 'Confirm the item is in place.' },
    ],
  },
  aed: {
    label: 'AED / Defibrillator',
    items: [
      { name: 'AED unit powers on', checkType: 'function', description: 'Switch it on and confirm it works.' },
      { name: 'AED pads (adult)', checkType: 'expiry' },
      { name: 'AED pads (pediatric)', checkType: 'expiry' },
      { name: 'AED battery level', checkType: 'level' },
    ],
  },
  vitals: {
    label: 'Basic Vitals Set',
    items: [
      { name: 'Blood pressure cuff (adult)', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'Blood pressure cuff (pediatric)', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'Stethoscope', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'Pulse oximeter', checkType: 'function', description: 'Switch it on and confirm it works.' },
      { name: 'Glucometer & test strips', checkType: 'expiry' },
      { name: 'Thermometer', checkType: 'function', description: 'Switch it on and confirm it works.' },
    ],
  },
  airway: {
    label: 'Airway Management',
    items: [
      { name: 'BVM (adult)', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'BVM (pediatric)', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'OPA set', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'NPA set', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'Suction unit', checkType: 'function', description: 'Switch it on and confirm it works.' },
      { name: 'Oxygen regulator', checkType: 'function', description: 'Switch it on and confirm it works.' },
      { name: 'Oxygen cylinder pressure', checkType: 'level' },
      { name: 'Non-rebreather masks', checkType: 'count' },
      { name: 'Nasal cannulas', checkType: 'count' },
    ],
  },
  ppe: {
    label: 'PPE / Turnout Gear',
    items: [
      { name: 'Helmet & face shield', checkType: 'function', description: 'Confirm the item passes inspection.' },
      { name: 'Turnout coat', checkType: 'function', description: 'Confirm the item passes inspection.' },
      { name: 'Turnout pants', checkType: 'function', description: 'Confirm the item passes inspection.' },
      { name: 'Boots', checkType: 'function', description: 'Confirm the item passes inspection.' },
      { name: 'Gloves (structural)', checkType: 'function', description: 'Confirm the item passes inspection.' },
      { name: 'Hood / balaclava', checkType: 'function', description: 'Confirm the item passes inspection.' },
    ],
  },
  hose: {
    label: 'Hose & Nozzles',
    items: [
      { name: 'Attack line (1.75")', checkType: 'function', description: 'Confirm the item passes inspection.' },
      { name: 'Supply line (5")', checkType: 'function', description: 'Confirm the item passes inspection.' },
      { name: 'Backup line (2.5")', checkType: 'function', description: 'Confirm the item passes inspection.' },
      {
        name: 'Nozzle (combination)',
        checkType: 'function',
        description: 'Open, close and change the pattern, and confirm it works.',
      },
      { name: 'Nozzle (smooth bore)', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'Wye / gated valve', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'Spanner wrenches', checkType: 'presence', description: 'Confirm the item is in place.' },
    ],
  },
  firstaid: {
    label: 'First Aid / Trauma',
    items: [
      { name: 'Trauma shears', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'Tourniquets', checkType: 'count' },
      { name: 'Hemostatic gauze', checkType: 'expiry' },
      { name: 'Chest seals', checkType: 'expiry' },
      { name: 'Gauze / bandages', checkType: 'count' },
      { name: 'Splint set', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'Cervical collars', checkType: 'count' },
      { name: 'Backboard & straps', checkType: 'presence', description: 'Confirm the item is in place.' },
    ],
  },
  lighting: {
    label: 'Lighting & Electrical',
    items: [
      { name: 'Scene lights', checkType: 'function', description: 'Switch it on and confirm it works.' },
      { name: 'Portable spotlight', checkType: 'function', description: 'Switch it on and confirm it works.' },
      { name: 'Flashlights', checkType: 'count' },
      { name: 'Light tower', checkType: 'function', description: 'Switch it on and confirm it works.' },
      { name: 'Extension cords', checkType: 'presence', description: 'Confirm the item is in place.' },
      { name: 'Power strip / adapter', checkType: 'presence', description: 'Confirm the item is in place.' },
    ],
  },
};
