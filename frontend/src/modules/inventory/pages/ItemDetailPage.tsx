/**
 * ItemDetailPage
 *
 * Full detail view for a single inventory item. Renders type-specific sections
 * based on the item's category item_type (electronics, uniform, PPE, etc.) and
 * tabbed panels for history, NFPA compliance, inspections, and exposures.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useSearchParams, Link } from 'react-router';
import {
  ArrowLeft,
  Printer,
  Pencil,
  User,
  MapPin,
  Calendar,
  Package,
  Clock,
  Wrench,
  Shield,
  AlertTriangle,
  Loader2,
  Radio,
  Shirt,
  HardHat,
  Cog,
} from 'lucide-react';
import { inventoryService } from '../../../services/api';
import { locationsService } from '../../../services/facilitiesServices';
import type {
  InventoryItem,
  InventoryCategory,
  ItemHistoryEvent,
  MaintenanceRecord,
  NFPACompliance,
  NFPACompliancePayload,
  NFPAExposureRecord,
  StorageAreaResponse,
  Location,
} from '../types';
import { getStatusStyle, getStatusLabel, getConditionColor, sizeLabel, styleAttributesLabel } from '../types';
import { getErrorMessage, toAppError } from '../../../utils/errorHandling';
import { ITEM_CONDITION_OPTIONS } from '../../../constants/enums';
import { Modal } from '../../../components/Modal';
import { ItemFormModal } from '../components/ItemFormModal';
import { LoadErrorAlert } from '../components/LoadErrorAlert';
import { VendorName } from '../components/VendorName';
import StockLotsPanel from '../components/StockLotsPanel';
import { NfcTagsCard } from '../components/NfcTagsCard';
import { ItemNfcLastSeen } from '../components/ItemNfcLastSeen';
import { useInventoryNfcEnabled } from '../hooks/useInventoryNfcEnabled';
import { VariantCapsules } from '../components/VariantCapsules';
import { getDisplayName } from '../utils/variantHelpers';
import { useTimezone } from '../../../hooks/useTimezone';
import { useAuthStore } from '../../../stores/authStore';
import { MemberPickerModal } from '../../../components/MemberPickerModal';
import { AssignTermsModal, type AssignTerms } from '../components/AssignTermsModal';
import {
  RETURN_NOTES_MAX,
  UnassignItemModal,
  type UnassignField,
  type UnassignReturn,
} from '../components/UnassignItemModal';
import { mapServerFieldErrors } from '../../../utils/serverFieldErrors';
import { formatDate, formatCurrency as fmtCurrencyUtil, getTodayLocalDate } from '../../../utils/dateFormatting';
import { formatHistoryDetails } from './itemHistoryDetails';
import { inventoryWord } from '../utils/inventoryWords';
import { onHandQuantity } from '../utils/onHand';
import { labelChangeAfterEdit } from '../utils/labelStaleness';
import type { LabelChange } from '../utils/labelStaleness';
import toast from 'react-hot-toast';
import { useDiscardGuard } from '../../../hooks/useDiscardGuard';
import { formCoercions } from '../../../utils/formValues';
import { OperationsPageHeader } from '../../../components/operations/OperationsPageHeader';

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const ITEM_DETAIL_TABS = ['history', 'nfpa', 'inspections', 'exposures', 'stock'] as const;
type Tab = (typeof ITEM_DETAIL_TABS)[number];

const HISTORY_ICONS: Record<string, React.ReactNode> = {
  assignment: <User className="h-4 w-4 text-blue-500" />,
  return: <Package className="h-4 w-4 text-green-500" />,
  checkout: <ArrowLeft className="h-4 w-4 text-yellow-500" />,
  checkin: <Package className="h-4 w-4 text-green-500" />,
  issuance: <Shirt className="h-4 w-4 text-purple-500" />,
  issuance_return: <Package className="h-4 w-4 text-teal-500" />,
  maintenance: <Wrench className="h-4 w-4 text-orange-500" />,
  label_printed: <Printer className="h-4 w-4 text-slate-500" />,
};

function typeIcon(itemType: string): React.ElementType {
  switch (itemType) {
    case 'electronics':
      return Radio;
    case 'uniform':
      return Shirt;
    case 'ppe':
      return HardHat;
    default:
      return Cog;
  }
}

function fmtCurrency(val: number | undefined | null): string {
  if (val == null) return '--';
  return fmtCurrencyUtil(val);
}

/** "name", "name and serial number", "name, asset tag and serial number". */
function joinFields(fields: string[]): string {
  if (fields.length <= 1) return fields[0] ?? '';
  return `${fields.slice(0, -1).join(', ')} and ${fields[fields.length - 1] ?? ''}`;
}

function labelFor(condition: string): string {
  return ITEM_CONDITION_OPTIONS.find((o) => o.value === condition)?.label ?? condition;
}

/* ------------------------------------------------------------------ */
/*  Card / Field components                                            */
/* ------------------------------------------------------------------ */

interface FieldProps {
  label: string;
  value: React.ReactNode;
}
const Field: React.FC<FieldProps> = ({ label, value }) => (
  // min-w-0 lets the grid track shrink below an unbroken value's width; without
  // it break-words has nothing to break against and the value bleeds into the
  // neighbouring column.
  <div className="min-w-0" data-testid="detail-field">
    <dt className="text-theme-text-muted text-xs">{label}</dt>
    <dd className="text-theme-text-primary mt-0.5 text-sm break-words">{value ?? '--'}</dd>
  </div>
);

interface CardProps {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  /** Buttons and notes that are not term/description pairs, so cannot live in the <dl>. */
  actions?: React.ReactNode;
}
const Card: React.FC<CardProps> = ({ title, icon, children, actions }) => (
  <div className="card-secondary p-4">
    <h3 className="text-theme-text-primary mb-3 flex items-center gap-2 text-sm font-semibold">
      {icon}
      {title}
    </h3>
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">{children}</dl>
    {actions}
  </div>
);

/* ------------------------------------------------------------------ */
/*  Main component                                                     */
/* ------------------------------------------------------------------ */

const ItemDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const tz = useTimezone();
  // This page is reachable by any viewer, so management actions are gated on
  // permission here as defense-in-depth (the backend enforces them too).
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const atStation = useAuthStore((s) => Boolean(s.user?.station));
  const canManage = checkPermission('inventory.manage');
  const { enabled: nfcEnabled } = useInventoryNfcEnabled(canManage);
  // A member reaches this page from their own issued gear, and the catalogue
  // above it is manager-only — so the error state's way out has to lead
  // somewhere they can open.
  const backTo = canManage ? '/inventory/items' : '/inventory/my-equipment';
  const backLabel = canManage ? 'Items' : 'My Issued Gear';

  // Core state
  const [item, setItem] = useState<InventoryItem | null>(null);
  const [category, setCategory] = useState<InventoryCategory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Tab state
  // Addressable, so an officer can send "here is where that lot is deployed"
  // as a link rather than as directions. Plain state before, which also broke
  // the Back button after a tab change and pinned the screenshot harness to
  // History. Fifth page to get this treatment.
  //
  // Derived from the URL rather than mirrored into state: mirroring reads the
  // parameter once, on mount, so every later URL change — which is what Back
  // is — would be ignored.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  //
  // History is the item's chain of custody, and GET /items/{id}/history is
  // gated on inventory.manage for that reason. A member reaches this page from
  // their own gear, so History is neither offered to nor requested for them:
  // the request could only fail, and the refusal read as an empty history.
  const defaultTab: Tab = canManage ? 'history' : 'stock';
  const activeTab: Tab =
    ITEM_DETAIL_TABS.includes(requestedTab as Tab) &&
    (requestedTab !== 'history' || canManage) &&
    // A shared station refuses exposure records: they can be medical.
    (requestedTab !== 'exposures' || !atStation)
      ? (requestedTab as Tab)
      : defaultTab;
  const setActiveTab = (tab: Tab) => setSearchParams({ tab });
  const [history, setHistory] = useState<ItemHistoryEvent[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceRecord[]>([]);
  const [nfpa, setNfpa] = useState<NFPACompliance | null>(null);
  const [exposures, setExposures] = useState<NFPAExposureRecord[]>([]);
  const [tabLoading, setTabLoading] = useState(false);
  // In place of the tab's body: a toast over "No exposure records found."
  // left the claim on screen after the warning had gone.
  const [tabError, setTabError] = useState<string | null>(null);

  // Location / storage area name resolution
  const [locationName, setLocationName] = useState<string | null>(null);
  const [storageAreaName, setStorageAreaName] = useState<string | null>(null);

  // Edit modal data
  const [showEditModal, setShowEditModal] = useState(false);
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [storageAreas, setStorageAreas] = useState<StorageAreaResponse[]>([]);

  // Assign modal
  const [showAssignModal, setShowAssignModal] = useState(false);
  // The member picked in the first step, held while the terms step asks
  // whether the assignment is permanent or temporary.
  const [assignTarget, setAssignTarget] = useState<{ userId: string; memberName: string } | null>(null);
  const [assigning, setAssigning] = useState(false);
  // Unassigning asks first and records the return condition.
  const [showUnassign, setShowUnassign] = useState(false);
  const [unassigning, setUnassigning] = useState(false);
  // A refusal the server put on a field of the assign or unassign dialog,
  // handed back to that dialog so it shows under the field (forms review F-2).
  const [assignDateError, setAssignDateError] = useState<string | undefined>();
  const [unassignErrors, setUnassignErrors] = useState<Partial<Record<UnassignField, string>> | undefined>();

  // NFPA compliance + exposure modals
  const [showNfpaModal, setShowNfpaModal] = useState(false);
  const [showExposureModal, setShowExposureModal] = useState(false);
  const [deconTarget, setDeconTarget] = useState<NFPAExposureRecord | null>(null);

  const itemType = category?.item_type ?? 'equipment';
  const isNfpa = category?.nfpa_tracking_enabled === true;
  const hasMaintenance = category?.requires_maintenance === true;

  /* ---------- load item + category -------------------------------- */
  // Resolves to the item as loaded, so a caller can compare it with the one
  // it had before; null when there is nothing to load or loading failed.
  const loadItem = useCallback(async (): Promise<InventoryItem | null> => {
    if (!id) return null;
    setLoading(true);
    setError(null);
    try {
      const [fetched, cats, locs, areas] = await Promise.all([
        inventoryService.getItem(id),
        inventoryService.getCategories(),
        locationsService.getLocations(),
        inventoryService.getStorageAreas({ flat: true }),
      ]);
      setItem(fetched);
      setCategories(cats);
      setLocations(locs);
      setStorageAreas(areas);
      const cat = cats.find((c) => c.id === fetched.category_id) ?? null;
      setCategory(cat);
      // Resolve location and storage area names
      if (fetched.location_id) {
        const loc = locs.find((l: { id: string }) => l.id === fetched.location_id);
        setLocationName(loc?.name ?? null);
      } else {
        setLocationName(null);
      }
      if (fetched.storage_area_id) {
        const area = areas.find((a: { id: string }) => a.id === fetched.storage_area_id);
        setStorageAreaName(area ? `${area.name}${area.label ? ` (${area.label})` : ''}` : null);
      } else {
        setStorageAreaName(null);
      }
      return fetched;
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to load item'));
      return null;
    } finally {
      setLoading(false);
    }
  }, [id]);

  // Set after an edit that left the printed label out of step with the item.
  const [labelChange, setLabelChange] = useState<LabelChange | null>(null);
  const handleItemSaved = () => {
    const before = item;
    void loadItem().then((after) => {
      setLabelChange(before && after ? labelChangeAfterEdit(before, after) : null);
    });
  };

  useEffect(() => {
    void loadItem();
  }, [loadItem]);

  /* ---------- load tab data --------------------------------------- */
  const loadTabData = useCallback(
    async (tab: Tab) => {
      if (!id) return;
      setTabLoading(true);
      setTabError(null);
      try {
        if (tab === 'history') {
          const res = await inventoryService.getItemHistory(id);
          setHistory(res.events);
        } else if (tab === 'inspections') {
          const records = await inventoryService.getItemMaintenanceHistory(id);
          setMaintenance(records);
        } else if (tab === 'nfpa') {
          // A 404 here means no compliance record has been started for the
          // item yet, which the tab already says; it is not a failure.
          try {
            setNfpa(await inventoryService.getNFPACompliance(id));
          } catch (err: unknown) {
            if (toAppError(err).status !== 404) throw err;
            setNfpa(null);
          }
        } else if (tab === 'exposures') {
          const data = await inventoryService.getExposureRecords(id);
          setExposures(data);
        }
      } catch (err: unknown) {
        setTabError(getErrorMessage(err, `Failed to load ${tab} data`));
      } finally {
        setTabLoading(false);
      }
    },
    [id]
  );

  useEffect(() => {
    void loadTabData(activeTab);
  }, [activeTab, loadTabData]);

  /* ---------- assign / unassign ----------------------------------- */
  const handleAssign = async (terms: AssignTerms) => {
    if (!id || !assignTarget) return;
    setAssigning(true);
    setAssignDateError(undefined);
    try {
      if (terms.assignment_type === 'temporary') {
        await inventoryService.createTemporaryLoan({
          item_id: id,
          user_id: assignTarget.userId,
          expected_return_at: terms.expected_return_date,
        });
        toast.success('Temporary loan created');
      } else {
        await inventoryService.assignItem(id, assignTarget.userId, terms);
        toast.success('Item assigned');
      }
      setAssignTarget(null);
      void loadItem();
    } catch (err: unknown) {
      const mapped = mapServerFieldErrors(err, {
        expected_return_date: { label: 'Return date' },
        expected_return_at: { label: 'Return date' },
      });
      const dateError = mapped?.fieldErrors.expected_return_date ?? mapped?.fieldErrors.expected_return_at;
      if (mapped && dateError) {
        setAssignDateError(dateError);
        toast.error(mapped.unmatched.join(' ') || 'Fix the return date, then assign again.');
      } else {
        toast.error(mapped?.unmatched.join(' ') || getErrorMessage(err, 'Failed to assign item'));
      }
    } finally {
      setAssigning(false);
    }
  };

  const handleUnassign = async (details: UnassignReturn) => {
    if (!id) return;
    setUnassigning(true);
    setUnassignErrors(undefined);
    try {
      await inventoryService.unassignItem(id, details);
      toast.success('Item unassigned');
      setShowUnassign(false);
      void loadItem();
    } catch (err: unknown) {
      const mapped = mapServerFieldErrors<UnassignField>(err, {
        return_condition: { label: 'Condition' },
        return_notes: { label: 'Return notes', maxLength: RETURN_NOTES_MAX },
      });
      if (mapped && Object.keys(mapped.fieldErrors).length > 0) {
        setUnassignErrors(mapped.fieldErrors);
        toast.error(mapped.unmatched.join(' ') || 'Fix the fields marked below, then unassign again.');
      } else {
        toast.error(mapped?.unmatched.join(' ') || getErrorMessage(err, 'Failed to unassign item'));
      }
    } finally {
      setUnassigning(false);
    }
  };

  /* ---------- loading / error ------------------------------------- */
  if (loading) {
    return (
      <div className="flex items-center justify-center py-24" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (error || !item) {
    return (
      <div className="mx-auto max-w-3xl py-12 text-center">
        <AlertTriangle className="mx-auto mb-3 h-10 w-10 text-red-500" />
        <p className="text-theme-text-primary font-medium">{error ?? 'Item not found'}</p>
        <Link to={backTo} className="btn-info mt-4 inline-block text-sm">
          Back to {backLabel}
        </Link>
      </div>
    );
  }

  /* ---------- available tabs -------------------------------------- */
  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: 'history', label: 'History', show: canManage },
    { key: 'stock', label: 'Stock Lots', show: true },
    { key: 'nfpa', label: 'NFPA Compliance', show: isNfpa },
    { key: 'inspections', label: 'Inspections', show: hasMaintenance },
    { key: 'exposures', label: 'Exposures', show: isNfpa && !atStation },
  ];
  const visibleTabs = tabs.filter((t) => t.show);

  /* ================================================================ */
  /*  Render                                                           */
  /* ================================================================ */
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* No header Back: a manager's trail leads to Inventory, and a member
          who came from their own gear has My Issued Gear in the strip. */}
      <OperationsPageHeader
        underHub="/inventory/admin"
        icon={typeIcon(itemType)}
        title={
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{getDisplayName(item)}</span>
            <VariantCapsules item={item} showLabels />
          </span>
        }
        breadcrumbLabel={getDisplayName(item)}
        subtitle={
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${getStatusStyle(item.status)}`}>
              {getStatusLabel(item.status)}
            </span>
            <span className={`text-xs font-medium ${getConditionColor(item.condition)}`}>
              {labelFor(item.condition)}
            </span>
            <span className="bg-theme-surface border-theme-surface-border text-theme-text-muted rounded border px-1.5 py-0.5 text-xs">
              {item.tracking_type === 'individual' ? 'Individual' : 'Pool'}
            </span>
          </div>
        }
        actions={
          canManage && (
            <>
              {/* Inside the manage gate with Edit: the label printer is
                  quartermaster work and /inventory/print-labels requires
                  inventory.manage, so offering it to the member who reached
                  this page from their own issued gear would be a button that
                  only ever lands on Access Denied. */}
              <Link
                to={`/inventory/print-labels?ids=${id ?? ''}`}
                className="btn-secondary btn-sm inline-flex items-center gap-1"
              >
                <Printer className="h-4 w-4" /> Print Barcode
              </Link>
              <button
                onClick={() => setShowEditModal(true)}
                className="btn-primary btn-sm inline-flex items-center gap-1"
              >
                <Pencil className="h-4 w-4" /> Edit
              </button>
            </>
          )
        }
      />

      {canManage && labelChange && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 sm:flex-row sm:items-center"
        >
          <Printer className="h-5 w-5 shrink-0 text-amber-800 dark:text-amber-300" aria-hidden="true" />
          <p className="text-theme-text-primary flex-1 text-sm">
            {labelChange.kind === 'code'
              ? 'The code on this item’s label changed, so the label on it no longer scans to it. Print a new one and replace it.'
              : `The label on this item still shows its old ${joinFields(labelChange.fields)}. It still scans, but print a new one to keep it in step.`}
          </p>
          <div className="flex gap-2">
            <Link
              to={`/inventory/print-labels?ids=${id ?? ''}`}
              className="btn-primary btn-sm inline-flex items-center gap-1"
            >
              <Printer className="h-4 w-4" aria-hidden="true" /> Print label
            </Link>
            <button type="button" onClick={() => setLabelChange(null)} className="btn-secondary btn-sm">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Detail cards grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Basic Info — always shown */}
        <Card title="Basic Info" icon={<Package className="h-4 w-4" />}>
          <Field label="Name" value={item.name} />
          <Field label="Category" value={category?.name ?? '--'} />
          <Field label="Tracking" value={item.tracking_type === 'individual' ? 'Individual' : 'Pool'} />
          <Field label="Status" value={getStatusLabel(item.status)} />
          <Field label="Condition" value={labelFor(item.condition)} />
          <Field label="Barcode" value={item.barcode || '--'} />
          <Field label="Asset Tag" value={item.asset_tag || '--'} />
          <Field
            label="Label Printed"
            value={
              item.label_printed_at
                ? `${formatDate(item.label_printed_at, tz)}${item.label_printed_by_name ? ` by ${item.label_printed_by_name}` : ''}`
                : 'Needs a label'
            }
          />
          <Field label="Description" value={item.description || '--'} />
          {item.also_called && item.also_called.length > 0 && (
            <Field label="Also called" value={item.also_called.join(', ')} />
          )}
          {item.notes && <Field label="Notes" value={item.notes} />}
        </Card>

        {/* Location — always shown */}
        <Card title="Location" icon={<MapPin className="h-4 w-4" />}>
          <Field label="Station" value={item.station || '--'} />
          <Field label="Location" value={locationName || item.location_id || '--'} />
          <Field label="Storage Area" value={storageAreaName || item.storage_location || '--'} />
        </Card>

        {/* Identity — electronics, ppe, equipment, tool, vehicle */}
        {['electronics', 'ppe', 'equipment', 'tool', 'vehicle'].includes(itemType) && (
          <Card title="Identity" icon={<Shield className="h-4 w-4" />}>
            <Field label="Serial Number" value={item.serial_number || '--'} />
            <Field label="Model Number" value={item.model_number || '--'} />
            <Field label="Manufacturer" value={item.manufacturer || '--'} />
          </Card>
        )}

        {/* Financial — shown when any cost data exists, or for typical asset types */}
        {(item.purchase_price != null ||
          item.current_value != null ||
          item.replacement_cost != null ||
          ['electronics', 'equipment', 'tool', 'vehicle'].includes(itemType)) && (
          <Card title="Financial" icon={<Calendar className="h-4 w-4" />}>
            <Field label="Purchase Price" value={fmtCurrency(item.purchase_price)} />
            <Field label="Current Value" value={fmtCurrency(item.current_value)} />
            <Field label="Replacement Cost" value={fmtCurrency(item.replacement_cost)} />
            <Field label="Purchase Date" value={formatDate(item.purchase_date, tz)} />
            {/* The tracked vendor is the answer when the item has one; a name
                that is only free text is muted, the same as in the reorder queue. */}
            <Field label="Vendor" value={<VendorName record={item} fallback="--" />} />
            <Field label="Warranty Exp." value={formatDate(item.warranty_expiration, tz)} />
          </Card>
        )}

        {/* Physical — uniform, ppe */}
        {['uniform', 'ppe'].includes(itemType) && (
          <Card title="Physical" icon={<Shirt className="h-4 w-4" />}>
            {/* sizeLabel, not toUpperCase: the stored value is a code, and
                upper-casing it renders `one_size` as ONE_SIZE and `xxxl` as
                XXXL where every picker in the app says One Size and 3XL. */}
            <Field label="Standard Size" value={sizeLabel(item.standard_size) || '--'} />
            <Field label="Style" value={styleAttributesLabel(item.style_attributes, item.style) || '--'} />
            <Field label="Size (legacy)" value={sizeLabel(item.size) || '--'} />
            <Field label="Color" value={item.color || '--'} />
          </Card>
        )}

        {/* Stock — every pool item: the count is the point of one, whatever its type */}
        {item.tracking_type === 'pool' && (
          <Card title="Stock" icon={<Package className="h-4 w-4" />}>
            {/* Lots and `quantity` are separate ledgers -- receiving a lot
                never touches the column, so an item stocked through lots
                (see the Stock tab) has a stale/zero quantity here unless
                this reads the same lot-derived total the list page and
                low-stock alerts already do. */}
            <Field label="Qty On Hand" value={onHandQuantity(item)} />
            <Field label="Qty Issued" value={item.quantity_issued} />
            <Field label="Unit" value={item.unit_of_measure || '--'} />
          </Card>
        )}

        {/* Inspection — ppe or items with requires_maintenance */}
        {(itemType === 'ppe' || hasMaintenance) && (
          <Card title="Inspection" icon={<Wrench className="h-4 w-4" />}>
            <Field label="Last Inspection" value={formatDate(item.last_inspection_date, tz)} />
            <Field label="Next Due" value={formatDate(item.next_inspection_due, tz)} />
            <Field label="Interval (days)" value={item.inspection_interval_days ?? '--'} />
          </Card>
        )}

        {/* Assignment — individual items */}
        {item.tracking_type === 'individual' && (
          <Card
            title="Assignment"
            icon={<User className="h-4 w-4" />}
            actions={
              item.assigned_to_user_id ? (
                canManage && (
                  <div className="mt-3">
                    <button onClick={() => setShowUnassign(true)} className="btn-secondary btn-sm">
                      Unassign
                    </button>
                  </div>
                )
              ) : item.status === 'checked_out' ? (
                <p className="text-theme-text-muted text-sm">Currently on a temporary loan</p>
              ) : (
                <div>
                  <p className="text-theme-text-muted mb-2 text-sm">Not currently assigned</p>
                  {/* The server assigns an available item only. */}
                  {canManage && item.status === 'available' && (
                    <button onClick={() => setShowAssignModal(true)} className="btn-info btn-sm">
                      Assign Item
                    </button>
                  )}
                </div>
              )
            }
          >
            {item.assigned_to_user_id && (
              <>
                <Field
                  label="Assigned To"
                  value={
                    <Link
                      to={`/members/${item.assigned_to_user_id}`}
                      className="text-blue-600 hover:underline dark:text-blue-400"
                    >
                      {item.assigned_to_name ?? item.assigned_to_user_id}
                    </Link>
                  }
                />
                <Field label="Assigned Date" value={formatDate(item.assigned_date, tz)} />
              </>
            )}
          </Card>
        )}

        {canManage && nfcEnabled && id && (
          <>
            <NfcTagsCard targetKind="item" targetId={id} targetName={item.name} />
            <ItemNfcLastSeen itemId={id} />
          </>
        )}
      </div>

      {/* ============================================================ */}
      {/*  Tabs                                                         */}
      {/* ============================================================ */}
      <div>
        <div className="border-theme-surface-border hscroll -mx-4 flex gap-4 border-b px-4 sm:mx-0 sm:px-0">
          {visibleTabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setActiveTab(t.key)}
              className={`shrink-0 border-b-2 pb-2 text-sm font-medium whitespace-nowrap transition-colors ${
                activeTab === t.key
                  ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                  : 'text-theme-text-muted hover:text-theme-text-primary border-transparent'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="mt-4 min-h-[120px]">
          {tabLoading ? (
            <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
              <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
            </div>
          ) : tabError ? (
            <LoadErrorAlert message={tabError} onRetry={() => void loadTabData(activeTab)} />
          ) : (
            <>
              {activeTab === 'history' && <HistoryTab events={history} tz={tz} />}
              {activeTab === 'stock' && <StockLotsPanel itemId={id ?? ''} canManage={canManage} />}
              {activeTab === 'nfpa' && isNfpa && (
                <NFPATab data={nfpa} tz={tz} canManage={canManage} onEdit={() => setShowNfpaModal(true)} />
              )}
              {activeTab === 'inspections' && hasMaintenance && (
                <InspectionsTab records={maintenance} tz={tz} itemId={id ?? ''} canManage={canManage} />
              )}
              {activeTab === 'exposures' && isNfpa && (
                <ExposuresTab
                  records={exposures}
                  tz={tz}
                  canManage={canManage}
                  onAdd={() => setShowExposureModal(true)}
                  onDecon={setDeconTarget}
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* Assign Modal — pick a member rather than pasting a user ID */}
      <MemberPickerModal
        isOpen={showAssignModal}
        onClose={() => setShowAssignModal(false)}
        title="Assign Item — Select a Member"
        onSelect={(member) => {
          setShowAssignModal(false);
          setAssignTarget(member);
        }}
      />
      <AssignTermsModal
        isOpen={assignTarget !== null}
        memberName={assignTarget?.memberName ?? ''}
        itemName={item.name}
        submitting={assigning}
        returnDateError={assignDateError}
        onClose={() => setAssignTarget(null)}
        onConfirm={(terms) => void handleAssign(terms)}
      />
      <UnassignItemModal
        isOpen={showUnassign}
        itemName={item.name}
        memberName={item.assigned_to_name ?? 'the member it is assigned to'}
        submitting={unassigning}
        serverErrors={unassignErrors}
        onClose={() => setShowUnassign(false)}
        onConfirm={(details) => void handleUnassign(details)}
      />

      {/* Edit Item Modal */}
      <ItemFormModal
        isOpen={showEditModal}
        onClose={() => setShowEditModal(false)}
        onSaved={handleItemSaved}
        categories={categories}
        locations={locations}
        storageAreas={storageAreas}
        editItem={item}
      />

      {/* NFPA Compliance Modal */}
      {showNfpaModal && (
        <NFPAComplianceModal
          itemId={id ?? ''}
          existing={nfpa}
          onClose={() => setShowNfpaModal(false)}
          onSaved={() => {
            setShowNfpaModal(false);
            void loadTabData('nfpa');
          }}
        />
      )}

      {deconTarget && (
        <DeconModal
          itemId={id ?? ''}
          record={deconTarget}
          tz={tz}
          onClose={() => setDeconTarget(null)}
          onSaved={() => {
            setDeconTarget(null);
            void loadTabData('exposures');
          }}
        />
      )}

      {/* Exposure Log Modal */}
      {showExposureModal && (
        <ExposureModal
          itemId={id ?? ''}
          onClose={() => setShowExposureModal(false)}
          onSaved={() => {
            setShowExposureModal(false);
            void loadTabData('exposures');
          }}
        />
      )}
    </div>
  );
};

/* ================================================================== */
/*  Tab panels                                                         */
/* ================================================================== */

/* ----- History Tab ------------------------------------------------ */

interface HistoryTabProps {
  events: ItemHistoryEvent[];
  tz: string;
}
const HistoryTab: React.FC<HistoryTabProps> = ({ events, tz }) => {
  if (events.length === 0) {
    return <p className="text-theme-text-muted py-4 text-sm">No history events recorded.</p>;
  }
  return (
    <ul className="space-y-3">
      {events.map((evt) => (
        <li key={evt.id} className="card flex items-start gap-3 p-3">
          <span className="mt-0.5">
            {HISTORY_ICONS[evt.type] ?? <Clock className="text-theme-text-muted h-4 w-4" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-theme-text-primary text-sm font-medium">
                {evt.type === 'checkout' ? evt.summary.replace(/^Checked out (by|to)/i, 'Lent to') : evt.summary}
              </span>
              <span className="text-theme-text-muted text-xs whitespace-nowrap">{formatDate(evt.date, tz)}</span>
            </div>
            {formatHistoryDetails(evt.details, tz) && (
              <p className="text-theme-text-muted mt-1 text-xs break-words">{formatHistoryDetails(evt.details, tz)}</p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
};

/* ----- NFPA Tab --------------------------------------------------- */

interface NFPATabProps {
  data: NFPACompliance | null;
  tz: string;
  canManage: boolean;
  onEdit: () => void;
}
const NFPATab: React.FC<NFPATabProps> = ({ data, tz, canManage, onEdit }) => {
  if (!data) {
    return (
      <div className="py-8 text-center">
        <Shield className="text-theme-text-muted mx-auto mb-2 h-8 w-8" />
        <p className="text-theme-text-muted mb-3 text-sm">No NFPA compliance data available.</p>
        {canManage && (
          <button onClick={onEdit} className="btn-info btn-sm">
            + Add NFPA Compliance
          </button>
        )}
      </div>
    );
  }
  return (
    <div>
      {canManage && (
        <div className="mb-3 flex justify-end">
          <button onClick={onEdit} className="btn-secondary btn-sm inline-flex items-center gap-1">
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card title="Lifecycle" icon={<Calendar className="h-4 w-4" />}>
          <Field label="Manufacture Date" value={formatDate(data.manufacture_date, tz)} />
          <Field label="First In Service" value={formatDate(data.first_in_service_date, tz)} />
          <Field label="Expected Retirement" value={formatDate(data.expected_retirement_date, tz)} />
          <Field label="Retired by Age" value={data.is_retired_by_age ? 'Yes' : 'No'} />
          {data.retirement_reason && <Field label="Retirement Reason" value={data.retirement_reason} />}
        </Card>
        <Card title="Ensemble / SCBA" icon={<Shield className="h-4 w-4" />}>
          <Field label="Ensemble ID" value={data.ensemble_id || '--'} />
          <Field label="Ensemble Role" value={inventoryWord(data.ensemble_role) || '--'} />
          <Field label="Cylinder Mfg Date" value={formatDate(data.cylinder_manufacture_date, tz)} />
          <Field label="Cylinder Exp." value={formatDate(data.cylinder_expiration_date, tz)} />
          <Field label="Hydrostatic Test" value={formatDate(data.hydrostatic_test_date, tz)} />
          <Field label="Hydrostatic Due" value={formatDate(data.hydrostatic_test_due, tz)} />
          <Field label="Flow Test" value={formatDate(data.flow_test_date, tz)} />
          <Field label="Flow Test Due" value={formatDate(data.flow_test_due, tz)} />
        </Card>
        {data.contamination_level && (
          <Card title="Contamination" icon={<AlertTriangle className="h-4 w-4" />}>
            <Field label="Level" value={inventoryWord(data.contamination_level)} />
          </Card>
        )}
      </div>
    </div>
  );
};

/* ----- Inspections Tab -------------------------------------------- */

interface InspectionsTabProps {
  records: MaintenanceRecord[];
  tz: string;
  itemId: string;
  canManage: boolean;
}
const InspectionsTab: React.FC<InspectionsTabProps> = ({ records, tz, itemId, canManage }) => (
  <div>
    <div className="mb-3 flex items-center justify-between">
      <h3 className="text-theme-text-primary text-sm font-semibold">Maintenance Records</h3>
      {/* /inventory/admin/maintenance — /inventory/maintenance matches no
          route, so this button dropped the reader on the dashboard. */}
      {canManage && (
        <Link to={`/inventory/admin/maintenance?item=${itemId}`} className="btn-info btn-sm">
          + Add Record
        </Link>
      )}
    </div>
    {records.length === 0 ? (
      <p className="text-theme-text-muted py-4 text-sm">No maintenance records found.</p>
    ) : (
      <div className="space-y-2">
        {records.map((rec) => (
          <div key={rec.id} className="card-secondary flex items-start justify-between gap-3 p-3">
            <div className="min-w-0">
              <p className="text-theme-text-primary text-sm font-medium">
                {inventoryWord(rec.maintenance_type)}{' '}
                {rec.passed != null && (
                  <span className={rec.passed ? 'text-green-700 dark:text-green-600' : 'text-red-600'}>
                    ({rec.passed ? 'Passed' : 'Failed'})
                  </span>
                )}
              </p>
              {rec.description && <p className="text-theme-text-muted mt-0.5 text-xs">{rec.description}</p>}
              {rec.performed_by && (
                <p className="text-theme-text-muted text-xs">By: {rec.performed_by_name ?? rec.performed_by}</p>
              )}
            </div>
            <div className="text-theme-text-muted text-right text-xs whitespace-nowrap">
              <p>{rec.completed_date ? formatDate(rec.completed_date, tz) : 'Pending'}</p>
              {rec.cost != null && <p>{fmtCurrency(rec.cost)}</p>}
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
);

/* ----- Exposures Tab ---------------------------------------------- */

interface ExposuresTabProps {
  records: NFPAExposureRecord[];
  tz: string;
  canManage: boolean;
  onAdd: () => void;
  onDecon: (record: NFPAExposureRecord) => void;
}
const ExposuresTab: React.FC<ExposuresTabProps> = ({ records, tz, canManage, onAdd, onDecon }) => (
  <div>
    <div className="mb-3 flex items-center justify-between">
      <h3 className="text-theme-text-primary text-sm font-semibold">Exposure Log</h3>
      {canManage && (
        <button onClick={onAdd} className="btn-info btn-sm">
          + Add Exposure
        </button>
      )}
    </div>
    {records.length === 0 ? (
      <p className="text-theme-text-muted py-4 text-sm">No exposure records found.</p>
    ) : (
      <div className="space-y-2">
        {records.map((rec) => (
          <div key={rec.id} className="card-secondary p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-theme-text-primary text-sm font-medium">{inventoryWord(rec.exposure_type)}</span>
              <span className="text-theme-text-muted text-xs">{formatDate(rec.exposure_date, tz)}</span>
            </div>
            {rec.incident_number && (
              <p className="text-theme-text-muted mt-0.5 text-xs">Incident: {rec.incident_number}</p>
            )}
            {rec.description && <p className="text-theme-text-muted mt-0.5 text-xs">{rec.description}</p>}
            <div className="mt-1 flex gap-3 text-xs">
              <span className={rec.decon_required ? 'text-orange-700 dark:text-orange-600' : 'text-theme-text-muted'}>
                Decon: {rec.decon_required ? 'Required' : 'Not required'}
              </span>
              {rec.decon_required && (
                <span className={rec.decon_completed ? 'text-green-700 dark:text-green-600' : 'text-red-600'}>
                  {rec.decon_completed ? `Completed ${formatDate(rec.decon_completed_date, tz)}` : 'Pending'}
                </span>
              )}
            </div>
            {canManage && rec.decon_required && !rec.decon_completed && (
              <button type="button" onClick={() => onDecon(rec)} className="btn-secondary btn-sm mt-2">
                Record decon done
              </button>
            )}
          </div>
        ))}
      </div>
    )}
  </div>
);

/* ================================================================== */
/*  NFPA / Exposure modals                                            */
/* ================================================================== */

const ENSEMBLE_ROLE_OPTIONS = ['coat', 'pants', 'helmet', 'gloves', 'boots', 'hood'];
const CONTAMINATION_OPTIONS = ['none', 'light', 'moderate', 'heavy', 'gross'];
const EXPOSURE_TYPE_OPTIONS = [
  'structure_fire',
  'vehicle_fire',
  'wildland_fire',
  'hazmat',
  'bloodborne_pathogen',
  'chemical',
  'smoke',
  'other',
];

const nfpaLabelClass = 'form-label-sm';
const nfpaInputClass = 'form-input w-full';

/** Trim an ISO date/datetime string down to the YYYY-MM-DD a date input expects. */
function toDateInput(v?: string | null): string {
  return v ? v.slice(0, 10) : '';
}

interface NFPAComplianceModalProps {
  itemId: string;
  existing: NFPACompliance | null;
  onClose: () => void;
  onSaved: () => void;
}
const NFPAComplianceModal: React.FC<NFPAComplianceModalProps> = ({ itemId, existing, onClose, onSaved }) => {
  const [form, setForm] = useState({
    manufacture_date: toDateInput(existing?.manufacture_date),
    first_in_service_date: toDateInput(existing?.first_in_service_date),
    expected_retirement_date: toDateInput(existing?.expected_retirement_date),
    retirement_reason: existing?.retirement_reason ?? '',
    ensemble_id: existing?.ensemble_id ?? '',
    ensemble_role: existing?.ensemble_role ?? '',
    cylinder_manufacture_date: toDateInput(existing?.cylinder_manufacture_date),
    cylinder_expiration_date: toDateInput(existing?.cylinder_expiration_date),
    hydrostatic_test_date: toDateInput(existing?.hydrostatic_test_date),
    hydrostatic_test_due: toDateInput(existing?.hydrostatic_test_due),
    flow_test_date: toDateInput(existing?.flow_test_date),
    flow_test_due: toDateInput(existing?.flow_test_due),
    contamination_level: existing?.contamination_level ?? '',
  });
  const [isRetiredByAge, setIsRetiredByAge] = useState(existing?.is_retired_by_age ?? false);
  const [saving, setSaving] = useState(false);

  const [initial] = useState(form);
  const requestClose = useDiscardGuard({
    isDirty:
      isRetiredByAge !== (existing?.is_retired_by_age ?? false) || JSON.stringify(form) !== JSON.stringify(initial),
    onClose,
  });

  const set = (key: keyof typeof form, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  const handleSave = async () => {
    setSaving(true);
    try {
      // On create a blank is omitted so `""` never reaches a Pydantic
      // validator. On edit it goes as an explicit null: the PATCH dumps with
      // `exclude_unset`, so an omitted key means "leave this alone", and a
      // wrong hydrostatic test date or contamination level survived being
      // cleared, behind a toast saying the record had been updated. These are
      // the dates an SCBA cylinder is taken out of service on.
      const { text, pick } = formCoercions(Boolean(existing));

      const payload: NFPACompliancePayload = {
        manufacture_date: pick(form.manufacture_date),
        first_in_service_date: pick(form.first_in_service_date),
        expected_retirement_date: pick(form.expected_retirement_date),
        retirement_reason: text(form.retirement_reason),
        ensemble_id: text(form.ensemble_id),
        ensemble_role: pick(form.ensemble_role),
        cylinder_manufacture_date: pick(form.cylinder_manufacture_date),
        cylinder_expiration_date: pick(form.cylinder_expiration_date),
        hydrostatic_test_date: pick(form.hydrostatic_test_date),
        hydrostatic_test_due: pick(form.hydrostatic_test_due),
        flow_test_date: pick(form.flow_test_date),
        flow_test_due: pick(form.flow_test_due),
        contamination_level: pick(form.contamination_level),
      };
      if (existing) {
        await inventoryService.updateNFPACompliance(itemId, { ...payload, is_retired_by_age: isRetiredByAge });
        toast.success('NFPA compliance updated');
      } else {
        await inventoryService.createNFPACompliance(itemId, payload);
        toast.success('NFPA compliance added');
      }
      onSaved();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save NFPA compliance'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={requestClose} title={existing ? 'Edit NFPA Compliance' : 'Add NFPA Compliance'} size="lg">
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="nfpa-manufacture-date" className={nfpaLabelClass}>
              Manufacture Date
            </label>
            <input
              id="nfpa-manufacture-date"
              type="date"
              value={form.manufacture_date}
              onChange={(e) => set('manufacture_date', e.target.value)}
              className={nfpaInputClass}
            />
          </div>
          <div>
            <label htmlFor="nfpa-first-in-service" className={nfpaLabelClass}>
              First In Service
            </label>
            <input
              id="nfpa-first-in-service"
              type="date"
              value={form.first_in_service_date}
              onChange={(e) => set('first_in_service_date', e.target.value)}
              className={nfpaInputClass}
            />
          </div>
          <div>
            <label htmlFor="nfpa-expected-retirement" className={nfpaLabelClass}>
              Expected Retirement
            </label>
            <input
              id="nfpa-expected-retirement"
              type="date"
              value={form.expected_retirement_date}
              onChange={(e) => set('expected_retirement_date', e.target.value)}
              className={nfpaInputClass}
            />
          </div>
          <div>
            <label htmlFor="nfpa-retirement-reason" className={nfpaLabelClass}>
              Retirement Reason
            </label>
            <input
              id="nfpa-retirement-reason"
              type="text"
              value={form.retirement_reason}
              onChange={(e) => set('retirement_reason', e.target.value)}
              className={nfpaInputClass}
              maxLength={255}
            />
          </div>
          <div>
            <label htmlFor="nfpa-ensemble-id" className={nfpaLabelClass}>
              Ensemble ID
            </label>
            <input
              id="nfpa-ensemble-id"
              type="text"
              value={form.ensemble_id}
              onChange={(e) => set('ensemble_id', e.target.value)}
              className={nfpaInputClass}
              maxLength={36}
            />
          </div>
          <div>
            <label htmlFor="nfpa-ensemble-role" className={nfpaLabelClass}>
              Ensemble Role
            </label>
            <select
              id="nfpa-ensemble-role"
              value={form.ensemble_role}
              onChange={(e) => set('ensemble_role', e.target.value)}
              className={nfpaInputClass}
            >
              <option value="">--</option>
              {ENSEMBLE_ROLE_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {inventoryWord(o)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="border-theme-surface-border border-t pt-3">
          <h4 className="text-theme-text-muted mb-2 text-xs font-semibold tracking-wide uppercase">SCBA / Cylinder</h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="nfpa-cylinder-mfg-date" className={nfpaLabelClass}>
                Cylinder Mfg Date
              </label>
              <input
                id="nfpa-cylinder-mfg-date"
                type="date"
                value={form.cylinder_manufacture_date}
                onChange={(e) => set('cylinder_manufacture_date', e.target.value)}
                className={nfpaInputClass}
              />
            </div>
            <div>
              <label htmlFor="nfpa-cylinder-expiration" className={nfpaLabelClass}>
                Cylinder Expiration
              </label>
              <input
                id="nfpa-cylinder-expiration"
                type="date"
                value={form.cylinder_expiration_date}
                onChange={(e) => set('cylinder_expiration_date', e.target.value)}
                className={nfpaInputClass}
              />
            </div>
            <div>
              <label htmlFor="nfpa-hydrostatic-test" className={nfpaLabelClass}>
                Hydrostatic Test
              </label>
              <input
                id="nfpa-hydrostatic-test"
                type="date"
                value={form.hydrostatic_test_date}
                onChange={(e) => set('hydrostatic_test_date', e.target.value)}
                className={nfpaInputClass}
              />
            </div>
            <div>
              <label htmlFor="nfpa-hydrostatic-due" className={nfpaLabelClass}>
                Hydrostatic Due
              </label>
              <input
                id="nfpa-hydrostatic-due"
                type="date"
                value={form.hydrostatic_test_due}
                onChange={(e) => set('hydrostatic_test_due', e.target.value)}
                className={nfpaInputClass}
              />
            </div>
            <div>
              <label htmlFor="nfpa-flow-test" className={nfpaLabelClass}>
                Flow Test
              </label>
              <input
                id="nfpa-flow-test"
                type="date"
                value={form.flow_test_date}
                onChange={(e) => set('flow_test_date', e.target.value)}
                className={nfpaInputClass}
              />
            </div>
            <div>
              <label htmlFor="nfpa-flow-test-due" className={nfpaLabelClass}>
                Flow Test Due
              </label>
              <input
                id="nfpa-flow-test-due"
                type="date"
                value={form.flow_test_due}
                onChange={(e) => set('flow_test_due', e.target.value)}
                className={nfpaInputClass}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="nfpa-contamination-level" className={nfpaLabelClass}>
              Contamination Level
            </label>
            <select
              id="nfpa-contamination-level"
              value={form.contamination_level}
              onChange={(e) => set('contamination_level', e.target.value)}
              className={nfpaInputClass}
            >
              <option value="">--</option>
              {CONTAMINATION_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {inventoryWord(o)}
                </option>
              ))}
            </select>
          </div>
          {existing && (
            <label className="text-theme-text-primary inline-flex items-center gap-2 pb-2 text-sm">
              <input
                type="checkbox"
                checked={isRetiredByAge}
                onChange={(e) => setIsRetiredByAge(e.target.checked)}
                className="form-checkbox"
              />
              Retired by age
            </label>
          )}
        </div>

        <div className="flex flex-col-reverse items-stretch justify-end gap-2 pt-2 sm:flex-row sm:items-center">
          <button onClick={requestClose} className="btn-secondary btn-md">
            Cancel
          </button>
          <button
            onClick={() => void handleSave()}
            disabled={saving}
            className="btn-info btn-md inline-flex items-center justify-center gap-1"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {existing ? 'Save Changes' : 'Add Compliance'}
          </button>
        </div>
      </div>
    </Modal>
  );
};

interface ExposureModalProps {
  itemId: string;
  onClose: () => void;
  onSaved: () => void;
}
const ExposureModal: React.FC<ExposureModalProps> = ({ itemId, onClose, onSaved }) => {
  const tz = useTimezone();
  const [form, setForm] = useState({
    exposure_type: 'structure_fire',
    exposure_date: getTodayLocalDate(tz),
    incident_number: '',
    description: '',
    decon_method: '',
    decon_completed_date: '',
  });
  const [deconRequired, setDeconRequired] = useState(false);
  const [deconCompleted, setDeconCompleted] = useState(false);
  const [saving, setSaving] = useState(false);

  const deconDone = deconRequired && deconCompleted;
  const [initial] = useState(form);
  const requestClose = useDiscardGuard({
    isDirty: deconRequired || JSON.stringify(form) !== JSON.stringify(initial),
    onClose,
  });

  const set = (key: keyof typeof form, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  const handleSave = async () => {
    if (!form.exposure_date) {
      toast.error('Exposure date is required');
      return;
    }
    setSaving(true);
    try {
      await inventoryService.createExposureRecord(itemId, {
        exposure_type: form.exposure_type,
        exposure_date: form.exposure_date,
        incident_number: form.incident_number.trim() || undefined,
        description: form.description.trim() || undefined,
        decon_required: deconRequired,
        // The boxes below are hidden once decon is not required or not done;
        // what was typed in them before must not be filed.
        decon_completed: deconDone,
        decon_completed_date: (deconDone && form.decon_completed_date) || undefined,
        decon_method: (deconDone && form.decon_method.trim()) || undefined,
      });
      toast.success('Exposure logged');
      onSaved();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to log exposure'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={requestClose} title="Log Exposure" size="md">
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="nfpa-exposure-type" className={nfpaLabelClass}>
              Exposure Type
            </label>
            <select
              id="nfpa-exposure-type"
              value={form.exposure_type}
              onChange={(e) => set('exposure_type', e.target.value)}
              className={nfpaInputClass}
            >
              {EXPOSURE_TYPE_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {inventoryWord(o)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="nfpa-exposure-date" className={nfpaLabelClass}>
              Exposure Date
            </label>
            <input
              id="nfpa-exposure-date"
              type="date"
              value={form.exposure_date}
              onChange={(e) => set('exposure_date', e.target.value)}
              className={nfpaInputClass}
              required
            />
          </div>
        </div>
        <div>
          <label htmlFor="nfpa-incident-number" className={nfpaLabelClass}>
            Incident Number
          </label>
          <input
            id="nfpa-incident-number"
            type="text"
            value={form.incident_number}
            onChange={(e) => set('incident_number', e.target.value)}
            className={nfpaInputClass}
            maxLength={100}
          />
        </div>
        <div>
          <label htmlFor="nfpa-description" className={nfpaLabelClass}>
            Description
          </label>
          <textarea
            id="nfpa-description"
            value={form.description}
            onChange={(e) => set('description', e.target.value)}
            className={nfpaInputClass}
            rows={2}
          />
        </div>
        <div className="flex flex-wrap gap-4">
          <label className="text-theme-text-primary inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={deconRequired}
              onChange={(e) => setDeconRequired(e.target.checked)}
              className="form-checkbox"
            />
            Decon required
          </label>
          {deconRequired && (
            <label className="text-theme-text-primary inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={deconCompleted}
                onChange={(e) => setDeconCompleted(e.target.checked)}
                className="form-checkbox"
              />
              Decon completed
            </label>
          )}
        </div>
        {deconRequired && deconCompleted && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="nfpa-decon-completed-date" className={nfpaLabelClass}>
                Decon Completed Date
              </label>
              <input
                id="nfpa-decon-completed-date"
                type="date"
                value={form.decon_completed_date}
                onChange={(e) => set('decon_completed_date', e.target.value)}
                className={nfpaInputClass}
              />
            </div>
            <div>
              <label htmlFor="nfpa-decon-method" className={nfpaLabelClass}>
                Decon Method
              </label>
              <input
                id="nfpa-decon-method"
                type="text"
                value={form.decon_method}
                onChange={(e) => set('decon_method', e.target.value)}
                className={nfpaInputClass}
                maxLength={255}
              />
            </div>
          </div>
        )}
        <div className="flex flex-col-reverse items-stretch justify-end gap-2 pt-2 sm:flex-row sm:items-center">
          <button onClick={requestClose} className="btn-secondary btn-md">
            Cancel
          </button>
          <button
            onClick={() => void handleSave()}
            disabled={saving}
            className="btn-info btn-md inline-flex items-center justify-center gap-1"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Log Exposure
          </button>
        </div>
      </div>
    </Modal>
  );
};

interface DeconModalProps {
  itemId: string;
  record: NFPAExposureRecord;
  tz: string;
  onClose: () => void;
  onSaved: () => void;
}
/** Closes an exposure's pending decontamination once the gear has been cleaned. */
const DeconModal: React.FC<DeconModalProps> = ({ itemId, record, tz, onClose, onSaved }) => {
  const [date, setDate] = useState(() => getTodayLocalDate(tz));
  const [method, setMethod] = useState(record.decon_method ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (!date) {
      setError('Enter the date the decontamination was done.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await inventoryService.completeExposureDecon(itemId, record.id, {
        decon_completed_date: date,
        decon_method: method.trim() || undefined,
      });
      toast.success('Decontamination recorded');
      onSaved();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to record the decontamination'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Record Decontamination" size="sm">
      <div className="space-y-4">
        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
        <p className="text-theme-text-secondary text-sm">
          {inventoryWord(record.exposure_type)}, {formatDate(record.exposure_date, tz)}
        </p>
        <div>
          <label htmlFor="decon-done-date" className={nfpaLabelClass}>
            Date done
          </label>
          <input
            id="decon-done-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={nfpaInputClass}
          />
        </div>
        <div>
          <label htmlFor="decon-done-method" className={nfpaLabelClass}>
            Method (optional)
          </label>
          <input
            id="decon-done-method"
            type="text"
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            className={nfpaInputClass}
            maxLength={255}
          />
        </div>
        <div className="flex flex-col-reverse items-stretch justify-end gap-2 pt-2 sm:flex-row sm:items-center">
          <button type="button" onClick={onClose} className="btn-secondary btn-md">
            Cancel
          </button>
          <button type="button" onClick={() => void handleSave()} disabled={saving} className="btn-info btn-md">
            Record
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default ItemDetailPage;
