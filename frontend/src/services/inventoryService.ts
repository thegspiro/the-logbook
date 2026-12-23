/**
 * inventoryService — extracted from services/api.ts
 */

import { AxiosError } from 'axios';
import api from './apiClient';
import type { Symbology } from './labelService';
import type { InventoryAuditFrequency, InventoryNfcTagKind, InventoryNfcTagStatus } from '../constants/enums';
import type { LabelSetup, LabelSetupSave } from '../modules/inventory/utils/labelSetups';
import type {
  ClearanceLineItem,
  CompleteClearancePayload,
  DepartureClearance,
  ResolveClearanceItemPayload,
} from '../modules/inventory/types/clearance';
import type {
  ItemPin,
  UserCheckoutItem,
  UserInventoryResponse,
  InventoryCategory,
  InventoryItem,
  LowStockAlert,
  MaintenanceRecord,
  MaintenanceRecordCreate,
  StorageAreaResponse,
  StorageAreaCreate,
  EquipmentRequestItem,
  RequestPriorityLiteral,
  WriteOffRequestItem,
  InventoryItemCreate,
  InventoryItemBulkEntry,
  InventoryItemBulkResult,
  ItemIssuance,
  InventoryItemsListResponse,
  ItemHistoryEvent,
  InventorySummary,
  InventorySetupStatus,
  CategoryPreset,
  CategoryPresetApplyResponse,
  InventoryCategoryCreate,
  ScanLookupResponse,
  ScanLookupResult,
  DistributeItemsRequest,
  DistributeItemsResponse,
  InventoryTransferRequest,
  InventoryTransferResponse,
  BatchReturnRequest,
  BatchReturnResponse,
  NFPACompliance,
  NFPACompliancePayload,
  NFPAExposureRecord,
  NFPASummary,
  NFPARetirementDueItem,
  MembersInventoryListResponse,
  InventoryImportResult,
  SizeVariantCreate,
  BulkIssuanceTarget,
  BulkIssuanceResponse,
  IssuanceAllowance,
  AllowanceCheck,
  ChargeManagementResponse,
  ReturnRequestItem,
  LocationInventorySummary,
  PutAwayResult,
  ReorderRequest,
  ReorderRequestCreate,
  ReorderRequestUpdate,
  InventoryVendor,
  InventoryVendorCreate,
  InventoryVendorUpdate,
  InventoryVendorContact,
  InventoryVendorContactCreate,
  InventoryVendorContactUpdate,
  UnlinkedVendorName,
  VendorAttachNameResult,
  VendorMergeResult,
  ItemVariantGroup,
  ItemVariantGroupCreate,
  EquipmentKit,
  EquipmentKitCreate,
  KitProductOption,
  KitIssuePlan,
  MemberSizePreferences,
  MemberSizePreferencesCreate,
  ImpactPlannerOptions,
  ImpactPlannerRequest,
  ImpactPlannerResult,
  ImpactPlannerReorderRequest,
  ImpactPlannerReorderResponse,
  ImpactPlannerIssueRequest,
  ImpactPlannerIssueResponse,
  ImpactPlan,
  ImpactPlanCreate,
  ImpactPlannerRequestSizesResponse,
  InventoryLot,
  InventoryLotBulkEntry,
  InventoryLotCreate,
  InventoryLotUpdate,
  StockMovementPage,
  ExpiringLot,
  FulfillmentOption,
  FulfillmentOptionsResponse,
  RequestableCatalogResponse,
} from './eventServices';
import type {
  InventoryAuditScheduleListResponse,
  InventoryAuditScheduleRow,
  InventoryNfcAuditCreate,
  InventoryNfcAuditDetail,
  InventoryNfcAuditListResponse,
  InventoryNfcMember,
  InventoryNfcMoveTarget,
  InventoryNfcPutAwayRequest,
  InventoryNfcPutAwayResponse,
  InventoryNfcResolveAnyRequest,
  InventoryNfcResolveAnyResponse,
  InventoryNfcResolveCheckRequest,
  InventoryNfcResolveCheckResponse,
  InventoryNfcRegisterFilters,
  InventoryNfcRegisterList,
  InventoryNfcResolveRequest,
  InventoryNfcScanListResponse,
  InventoryNfcSettings,
  InventoryNfcTag,
  InventoryNfcTagBulkStatusResponse,
  InventoryNfcTagCreate,
  InventoryNfcTagListResponse,
  InventoryNfcTagMove,
  InventoryNfcTagUpdate,
  InventoryNfcUntaggedListResponse,
  KioskActionResponse,
  KioskIdentifyResponse,
  KioskItemRequest,
  KioskPreviewResponse,
  KioskReturnRequest,
  NotSeenFilters,
  NotSeenReport,
} from '../modules/inventory/types/nfc';
import { asArray, expectArray } from '../utils/asArray';
import { withRetryKey } from '../utils/retryKey';

/** Post a stock change so that a double tap or a retry makes it once. */
const postOnce = <T>(url: string, payload: object) =>
  withRetryKey(url, payload, (idempotency_key) => api.post<T>(url, { ...payload, idempotency_key }));

export const inventoryService = {
  /**
   * `includeUserId` keeps that one member in the result whatever their status.
   * A departure clearance is created after the drop has already made the
   * member inactive, so the person the clearance queue links to is the one the
   * active-only default leaves out.
   */
  async getMembersSummary(search?: string, includeUserId?: string): Promise<MembersInventoryListResponse> {
    const params: Record<string, string> = {};
    if (search) params.search = search;
    if (includeUserId) params.userId = includeUserId;
    const response = await api.get<MembersInventoryListResponse>('/inventory/members-summary', {
      params: Object.keys(params).length > 0 ? params : undefined,
    });
    // An empty roster reads as "nobody holds any gear", which is a claim the
    // quartermaster acts on; a body without the list is a failed load.
    return { ...response.data, members: expectArray(response.data?.members, 'member list') };
  },

  async getUserInventory(userId: string): Promise<UserInventoryResponse> {
    const response = await api.get<UserInventoryResponse>(`/inventory/users/${userId}/inventory`);
    return response.data;
  },

  async getImpactPlannerOptions(): Promise<ImpactPlannerOptions> {
    const response = await api.get<ImpactPlannerOptions>('/inventory/impact-planner/options');
    // Filter choices only: a malformed body leaves the planner with nothing to
    // pick rather than taking the page down.
    const data = response.data;
    return {
      statuses: asArray(data?.statuses),
      membership_types: asArray(data?.membership_types),
      ranks: asArray(data?.ranks),
      stations: asArray(data?.stations),
      positions: asArray(data?.positions),
      categories: asArray(data?.categories),
      size_fields: asArray(data?.size_fields),
    };
  },

  async analyzeImpact(request: ImpactPlannerRequest): Promise<ImpactPlannerResult> {
    const response = await api.post<ImpactPlannerResult>('/inventory/impact-planner', request);
    return response.data;
  },

  async createReorderFromPlan(request: ImpactPlannerReorderRequest): Promise<ImpactPlannerReorderResponse> {
    const response = await api.post<ImpactPlannerReorderResponse>('/inventory/impact-planner/reorder', request);
    return response.data;
  },

  async exportPlanPdf(request: ImpactPlannerRequest): Promise<Blob> {
    const response = await api.post<Blob>('/inventory/impact-planner/pdf', request, {
      responseType: 'blob',
    });
    return response.data;
  },

  async bulkIssueFromPlan(request: ImpactPlannerIssueRequest): Promise<ImpactPlannerIssueResponse> {
    const response = await api.post<ImpactPlannerIssueResponse>('/inventory/impact-planner/issue', request);
    return response.data;
  },

  async requestMemberSizes(request: ImpactPlannerRequest): Promise<ImpactPlannerRequestSizesResponse> {
    const response = await api.post<ImpactPlannerRequestSizesResponse>(
      '/inventory/impact-planner/request-sizes',
      request
    );
    return response.data;
  },

  async getImpactPlans(): Promise<ImpactPlan[]> {
    const response = await api.get<ImpactPlan[]>('/inventory/impact-planner/plans');
    return asArray(response.data);
  },

  async createImpactPlan(data: ImpactPlanCreate): Promise<ImpactPlan> {
    const response = await api.post<ImpactPlan>('/inventory/impact-planner/plans', data);
    return response.data;
  },

  async deleteImpactPlan(planId: string): Promise<void> {
    await api.delete(`/inventory/impact-planner/plans/${planId}`);
  },

  async getSummary(): Promise<InventorySummary> {
    const response = await api.get<InventorySummary>('/inventory/summary');
    return response.data;
  },

  async getSummaryByLocation(): Promise<LocationInventorySummary[]> {
    const response = await api.get<LocationInventorySummary[]>('/inventory/summary/by-location');
    return asArray(response.data);
  },

  async getCategories(itemType?: string, activeOnly: boolean = true): Promise<InventoryCategory[]> {
    const response = await api.get<InventoryCategory[]>('/inventory/categories', {
      params: { item_type: itemType, active_only: activeOnly },
    });
    return asArray(response.data);
  },

  async createCategory(data: InventoryCategoryCreate): Promise<InventoryCategory> {
    const response = await api.post<InventoryCategory>('/inventory/categories', data);
    return response.data;
  },

  // Guided setup
  async getSetupStatus(): Promise<InventorySetupStatus> {
    const response = await api.get<InventorySetupStatus>('/inventory/setup/status');
    return response.data;
  },

  async getCategoryPresets(): Promise<CategoryPreset[]> {
    const response = await api.get<CategoryPreset[]>('/inventory/setup/category-presets');
    return asArray(response.data);
  },

  async applyCategoryPresets(keys: string[]): Promise<CategoryPresetApplyResponse> {
    const response = await api.post<CategoryPresetApplyResponse>('/inventory/setup/category-presets', { keys });
    return response.data;
  },

  /**
   * Every colour the org stocks. Colour is free text by design, so unlike
   * sizes and styles there is no constant to render the filter from; deriving
   * it from the loaded page meant a colour past the first page could not be
   * selected, and picking one collapsed the list to that colour alone.
   */
  async getItemColors(): Promise<string[]> {
    const response = await api.get<string[]>('/inventory/items/colors');
    return response.data;
  },

  async getItems(params?: {
    category_id?: string | undefined;
    status?: string | undefined;
    condition?: string | undefined;
    item_type?: string | undefined;
    location_id?: string | undefined;
    /** Restrict to items filed under no location — the "Unassigned" bucket. */
    unassigned_location?: boolean | undefined;
    storage_area_id?: string | undefined;
    vendor_id?: string | undefined;
    /** Only items at or below their reorder point — the set the low-stock alert email lists. */
    low_stock?: boolean | undefined;
    /** Only items filed under a category at or below its low-stock threshold — the categories the dashboard's Low stock tile counts. */
    low_stock_categories?: boolean | undefined;
    /** These three reached the API untyped: the caller spreads a filter object,
     *  which slips past TS's excess-property check (CLAUDE.md pitfall #5). */
    size?: string | undefined;
    color?: string | undefined;
    style?: string | undefined;
    search?: string | undefined;
    /** With `search`, also return items whose name or "also called" names merely resemble it, below the exact matches. */
    fuzzy?: boolean | undefined;
    active_only?: boolean | undefined;
    /** false = still needs a label; true = label confirmed printed. */
    label_printed?: boolean | undefined;
    sort_by?: string | undefined;
    sort_order?: 'asc' | 'desc' | undefined;
    /** Groups the list by a dimension. Changes row ORDER and fills
     *  `groups` with whole-set counts; never changes which items match. */
    group_by?: string | undefined;
    skip?: number | undefined;
    limit?: number | undefined;
  }): Promise<InventoryItemsListResponse> {
    const response = await api.get<InventoryItemsListResponse>('/inventory/items', { params });
    return response.data;
  },

  async getItem(itemId: string): Promise<InventoryItem> {
    const response = await api.get<InventoryItem>(`/inventory/items/${itemId}`);
    return response.data;
  },

  /**
   * Pin an item to the caller's own shortlist, appended at the end.
   *
   * Idempotent server-side — pinning something already pinned returns the
   * existing entry rather than erroring, so a double-tap is harmless.
   */
  async pinItem(itemId: string): Promise<ItemPin> {
    const response = await api.post<ItemPin>(`/inventory/items/${itemId}/pin`);
    return response.data;
  },

  async unpinItem(itemId: string): Promise<void> {
    await api.delete(`/inventory/items/${itemId}/pin`);
  },

  /**
   * Rewrite the shortlist order. Must carry EVERY pinned item id, not just the
   * ones that moved: the backend rejects a partial list rather than guessing,
   * because a short list is indistinguishable from a stale tab dropping a pin.
   */
  async getItemPins(): Promise<ItemPin[]> {
    const response = await api.get<ItemPin[]>('/inventory/items/pins');
    return response.data;
  },

  async reorderItemPins(orderedItemIds: string[]): Promise<ItemPin[]> {
    const response = await api.put<ItemPin[]>('/inventory/items/pins/order', {
      ordered_item_ids: orderedItemIds,
    });
    return response.data;
  },

  async getItemHistory(itemId: string): Promise<{ events: ItemHistoryEvent[] }> {
    const response = await api.get<{ events: ItemHistoryEvent[] }>(`/inventory/items/${itemId}/history`);
    return response.data;
  },

  /**
   * Create a catalog item, or get back the one already carrying the name.
   *
   * One call rather than a check followed by a create: `getItems` cannot prove
   * absence (it excludes medical types and returns one page), and a check made
   * here leaves seconds before the write in which somebody else can file the
   * same name. `created` says which happened.
   */
  async createItemIfAbsent(data: InventoryItemCreate): Promise<{ item: InventoryItem; created: boolean }> {
    const response = await api.post<{ item: InventoryItem; created: boolean }>(
      '/inventory/items/create-if-absent',
      data
    );
    return response.data;
  },

  async createItem(data: InventoryItemCreate): Promise<InventoryItem> {
    const response = await api.post<InventoryItem>('/inventory/items', data);
    return response.data;
  },

  async createItemsBulk(entries: InventoryItemBulkEntry[]): Promise<InventoryItemBulkResult> {
    const response = await api.post<InventoryItemBulkResult>('/inventory/items/bulk', { entries });
    return response.data;
  },

  async updateItem(itemId: string, data: Partial<InventoryItemCreate>): Promise<InventoryItem> {
    const response = await api.patch<InventoryItem>(`/inventory/items/${itemId}`, data);
    return response.data;
  },

  async retireItem(itemId: string, notes?: string): Promise<void> {
    await api.post(`/inventory/items/${itemId}/retire`, { notes });
  },

  async assignItem(
    itemId: string,
    userId: string,
    options?: {
      assignment_type?: 'permanent' | 'temporary';
      assignment_reason?: string | undefined;
      // Required by the API for a temporary assignment, refused on a permanent one.
      expected_return_date?: string | undefined;
    }
  ): Promise<{ id: string; item_id: string; user_id: string; is_active: boolean }> {
    const response = await api.post<{ id: string; item_id: string; user_id: string; is_active: boolean }>(
      `/inventory/items/${itemId}/assign`,
      {
        item_id: itemId,
        user_id: userId,
        assignment_type: options?.assignment_type ?? 'permanent',
        assignment_reason: options?.assignment_reason,
        expected_return_date: options?.expected_return_date,
      }
    );
    return response.data;
  },

  async unassignItem(
    itemId: string,
    options?: { return_condition?: string | undefined; return_notes?: string | undefined }
  ): Promise<{ message: string }> {
    const response = await api.post<{ message: string }>(`/inventory/items/${itemId}/unassign`, {
      return_condition: options?.return_condition,
      return_notes: options?.return_notes,
    });
    return response.data;
  },

  async checkoutItem(data: {
    item_id: string;
    user_id: string;
    expected_return_at?: string;
    checkout_reason?: string;
  }): Promise<{ id: string }> {
    const response = await api.post<{ id: string }>('/inventory/checkout', data);
    return response.data;
  },

  /** Create a dated temporary loan. The legacy wire route remains stable. */
  async createTemporaryLoan(data: {
    item_id: string;
    user_id: string;
    expected_return_at?: string;
    checkout_reason?: string;
  }): Promise<{ id: string }> {
    const response = await api.post<{ id: string }>('/inventory/checkout', data);
    return response.data;
  },

  async checkInItem(checkoutId: string, returnCondition: string, damageNotes?: string): Promise<void> {
    await api.post(`/inventory/checkout/${checkoutId}/checkin`, {
      return_condition: returnCondition,
      damage_notes: damageNotes,
    });
  },

  async extendCheckout(
    checkoutId: string,
    expectedReturnAt: string
  ): Promise<{ message: string; expected_return_at: string }> {
    const response = await api.patch<{ message: string; expected_return_at: string }>(
      `/inventory/checkout/${checkoutId}/extend`,
      { expected_return_at: expectedReturnAt }
    );
    return response.data;
  },

  async getActiveCheckouts(): Promise<{ checkouts: UserCheckoutItem[]; total: number }> {
    const response = await api.get<{ checkouts: UserCheckoutItem[]; total: number }>('/inventory/checkout/active');
    return response.data;
  },

  async getOverdueCheckouts(): Promise<{ checkouts: UserCheckoutItem[]; total: number }> {
    // The endpoint's maximum: the work queue lists every overdue loan, and the
    // default of 50 left the rest out without saying so.
    const response = await api.get<{ checkouts: UserCheckoutItem[]; total: number }>('/inventory/checkout/overdue', {
      params: { limit: 200 },
    });
    return response.data;
  },

  async checkInTemporaryLoan(loanId: string, returnCondition: string, damageNotes?: string): Promise<void> {
    await api.post(`/inventory/checkout/${loanId}/checkin`, {
      return_condition: returnCondition,
      damage_notes: damageNotes,
    });
  },

  async extendTemporaryLoan(
    loanId: string,
    expectedReturnAt: string
  ): Promise<{ message: string; expected_return_at: string }> {
    const response = await api.patch<{ message: string; expected_return_at: string }>(
      `/inventory/checkout/${loanId}/extend`,
      { expected_return_at: expectedReturnAt }
    );
    return response.data;
  },

  async getActiveTemporaryLoans(): Promise<{ checkouts: UserCheckoutItem[]; total: number }> {
    const response = await api.get<{ checkouts: UserCheckoutItem[]; total: number }>('/inventory/checkout/active', {
      params: { limit: 200 },
    });
    return response.data;
  },

  async getOverdueTemporaryLoans(): Promise<{ checkouts: UserCheckoutItem[]; total: number }> {
    // The endpoint's maximum, not its default of 50: the dashboard's Overdue
    // returns tile counts every overdue loan and links here (DASH-37).
    const response = await api.get<{ checkouts: UserCheckoutItem[]; total: number }>('/inventory/checkout/overdue', {
      params: { limit: 200 },
    });
    return response.data;
  },

  async getDepartureClearances(params?: { status?: string }): Promise<{
    clearances: Array<{
      id: string;
      user_id: string;
      member_name?: string | null;
      status: string;
      items_outstanding: number;
      initiated_at: string;
      return_deadline?: string;
    }>;
    total: number;
  }> {
    const response = await api.get('/inventory/clearances', { params });
    return response.data as {
      clearances: Array<{
        id: string;
        user_id: string;
        member_name?: string | null;
        status: string;
        items_outstanding: number;
        initiated_at: string;
        return_deadline?: string;
      }>;
      total: number;
    };
  },

  async getDepartureClearance(clearanceId: string): Promise<DepartureClearance> {
    const response = await api.get<DepartureClearance>(`/inventory/clearances/${clearanceId}`);
    return response.data;
  },

  async resolveClearanceItem(
    clearanceId: string,
    lineItemId: string,
    data: ResolveClearanceItemPayload
  ): Promise<ClearanceLineItem> {
    const response = await api.post<ClearanceLineItem>(
      `/inventory/clearances/${clearanceId}/items/${lineItemId}/resolve`,
      data
    );
    return response.data;
  },

  async completeClearance(clearanceId: string, data: CompleteClearancePayload): Promise<DepartureClearance> {
    const response = await api.post<DepartureClearance>(`/inventory/clearances/${clearanceId}/complete`, data);
    return response.data;
  },

  async getLowStockItems(): Promise<LowStockAlert[]> {
    const response = await api.get<LowStockAlert[]>('/inventory/low-stock');
    return asArray(response.data);
  },

  async getMaintenanceDueItems(daysAhead: number = 30): Promise<InventoryItem[]> {
    const response = await api.get<InventoryItem[]>('/inventory/maintenance/due', {
      params: { days_ahead: daysAhead },
    });
    return asArray(response.data);
  },

  /** Active items that need inspecting and have never had one (W42-6). */
  async getNeverInspectedItems(): Promise<InventoryItem[]> {
    const response = await api.get<InventoryItem[]>('/inventory/maintenance/never-inspected');
    return asArray(response.data);
  },

  async getItemMaintenanceHistory(itemId: string): Promise<MaintenanceRecord[]> {
    const response = await api.get<MaintenanceRecord[]>(`/inventory/items/${itemId}/maintenance`);
    return asArray(response.data);
  },

  /** Records not yet completed, oldest first — what "Complete work" closes (INV-17). */
  async getOpenMaintenanceRecords(itemId: string): Promise<MaintenanceRecord[]> {
    const response = await api.get<MaintenanceRecord[]>(`/inventory/items/${itemId}/maintenance`, {
      params: { open_only: true },
    });
    return asArray(response.data);
  },

  async createMaintenanceRecord(data: MaintenanceRecordCreate): Promise<MaintenanceRecord> {
    const response = await api.post<MaintenanceRecord>('/inventory/maintenance', data);
    return response.data;
  },

  async updateMaintenanceRecord(
    itemId: string,
    recordId: string,
    data: Partial<MaintenanceRecordCreate>
  ): Promise<MaintenanceRecord> {
    const response = await api.patch<MaintenanceRecord>(`/inventory/items/${itemId}/maintenance/${recordId}`, data);
    return response.data;
  },

  // Storage Areas
  async getStorageAreas(params?: {
    location_id?: string;
    parent_id?: string;
    flat?: boolean;
  }): Promise<StorageAreaResponse[]> {
    const response = await api.get<StorageAreaResponse[]>('/inventory/storage-areas', { params });
    return asArray(response.data);
  },

  async createStorageArea(data: StorageAreaCreate): Promise<StorageAreaResponse> {
    const response = await api.post<StorageAreaResponse>('/inventory/storage-areas', data);
    return response.data;
  },

  async updateStorageArea(areaId: string, data: Partial<StorageAreaCreate>): Promise<StorageAreaResponse> {
    const response = await api.put<StorageAreaResponse>(`/inventory/storage-areas/${areaId}`, data);
    return response.data;
  },

  async deleteStorageArea(areaId: string): Promise<void> {
    await api.delete(`/inventory/storage-areas/${areaId}`);
  },

  // Pool item issuance
  async issueFromPool(
    itemId: string,
    userId: string,
    quantity: number = 1,
    issueReason?: string,
    overrideAllowance: boolean = false
  ): Promise<ItemIssuance> {
    const response = await postOnce<ItemIssuance>(`/inventory/items/${itemId}/issue`, {
      user_id: userId,
      quantity,
      issue_reason: issueReason,
      override_allowance: overrideAllowance,
    });
    return response.data;
  },

  async returnToPool(
    issuanceId: string,
    options?: { return_condition?: string; return_notes?: string; quantity_returned?: number }
  ): Promise<{ message: string }> {
    const response = await postOnce<{ message: string }>(`/inventory/issuances/${issuanceId}/return`, {
      return_condition: options?.return_condition,
      return_notes: options?.return_notes,
      quantity_returned: options?.quantity_returned,
    });
    return response.data;
  },

  async getItemIssuances(itemId: string, activeOnly: boolean = true): Promise<ItemIssuance[]> {
    const response = await api.get<ItemIssuance[]>(`/inventory/items/${itemId}/issuances`, {
      params: { active_only: activeOnly },
    });
    return asArray(response.data);
  },

  // Size variant quick-create
  async createSizeVariants(
    data: SizeVariantCreate
  ): Promise<{ created_count: number; skipped_count?: number; items: InventoryItem[] }> {
    const response = await api.post<{ created_count: number; items: InventoryItem[] }>(
      '/inventory/items/create-variants',
      data
    );
    return response.data;
  },

  // Bulk issuance
  async bulkIssueFromPool(itemId: string, targets: BulkIssuanceTarget[]): Promise<BulkIssuanceResponse> {
    const response = await postOnce<BulkIssuanceResponse>(`/inventory/items/${itemId}/bulk-issue`, { targets });
    return response.data;
  },

  // Issuance allowances
  async getAllowances(): Promise<IssuanceAllowance[]> {
    const response = await api.get<IssuanceAllowance[]>('/inventory/allowances');
    return asArray(response.data);
  },

  async createAllowance(data: {
    category_id: string;
    role_id?: string | undefined;
    max_quantity: number;
    period_type?: string;
  }): Promise<IssuanceAllowance> {
    const response = await api.post<IssuanceAllowance>('/inventory/allowances', data);
    return response.data;
  },

  async updateAllowance(
    id: string,
    data: { max_quantity?: number; period_type?: string; is_active?: boolean }
  ): Promise<IssuanceAllowance> {
    const response = await api.put<IssuanceAllowance>(`/inventory/allowances/${id}`, data);
    return response.data;
  },

  async deleteAllowance(id: string): Promise<void> {
    await api.delete(`/inventory/allowances/${id}`);
  },

  async checkAllowance(userId: string, categoryId: string): Promise<AllowanceCheck> {
    const response = await api.get<AllowanceCheck>(`/inventory/allowances/check/${userId}/${categoryId}`);
    return response.data;
  },

  // Cost recovery
  async updateIssuanceCharge(
    issuanceId: string,
    chargeStatus: string,
    chargeAmount?: number,
    /** Required to change a charge already applied; kept in the audit log. */
    reason?: string,
    /** The applied charge as shown; the server refuses (409) if it has changed. */
    expectedAmount?: number
  ): Promise<ItemIssuance> {
    const response = await api.put<ItemIssuance>(`/inventory/issuances/${issuanceId}/charge`, {
      charge_status: chargeStatus,
      charge_amount: chargeAmount,
      reason,
      expected_amount: expectedAmount,
    });
    return response.data;
  },

  // Barcode scan / quick-action methods
  async lookupByCode(code: string): Promise<ScanLookupResponse> {
    const response = await api.get<ScanLookupResponse>('/inventory/lookup', {
      params: { code },
    });
    return response.data;
  },

  // NFC tag tracking — every call but getNfcSettings is refused with 403
  // while the organization has the setting off.
  async getNfcSettings(): Promise<InventoryNfcSettings> {
    const response = await api.get<InventoryNfcSettings>('/inventory/nfc/settings');
    return response.data;
  },

  async resolveNfcTag(data: InventoryNfcResolveRequest): Promise<ScanLookupResult> {
    const response = await api.post<ScanLookupResult>('/inventory/nfc/resolve', data);
    return response.data;
  },

  async resolveAnyNfcTag(data: InventoryNfcResolveAnyRequest): Promise<InventoryNfcResolveAnyResponse> {
    const response = await api.post<InventoryNfcResolveAnyResponse>('/inventory/nfc/resolve-any', data);
    return response.data;
  },

  async resolveCheckNfcTag(data: InventoryNfcResolveCheckRequest): Promise<InventoryNfcResolveCheckResponse> {
    const response = await api.post<InventoryNfcResolveCheckResponse>('/inventory/nfc/resolve-check', data);
    return { ...response.data, template_item_ids: expectArray(response.data?.template_item_ids, 'checklist tap') };
  },

  async getCheckCompartmentNfcTags(compartmentId: string): Promise<InventoryNfcTagListResponse> {
    const response = await api.get<InventoryNfcTagListResponse>(
      `/inventory/check-compartments/${compartmentId}/nfc-tags`
    );
    return response.data;
  },

  async linkCheckCompartmentNfcTag(compartmentId: string, data: InventoryNfcTagCreate): Promise<InventoryNfcTag> {
    const response = await api.post<InventoryNfcTag>(`/inventory/check-compartments/${compartmentId}/nfc-tags`, data);
    return response.data;
  },

  async putAwayItem(data: InventoryNfcPutAwayRequest): Promise<InventoryNfcPutAwayResponse> {
    const response = await api.post<InventoryNfcPutAwayResponse>('/inventory/nfc/put-away', data);
    return response.data;
  },

  async getItemNfcScans(itemId: string, limit?: number): Promise<InventoryNfcScanListResponse> {
    const response = await api.get<InventoryNfcScanListResponse>(`/inventory/items/${itemId}/nfc-scans`, {
      params: { limit },
    });
    return response.data;
  },

  async getStorageAreaNfcTags(storageAreaId: string): Promise<InventoryNfcTagListResponse> {
    const response = await api.get<InventoryNfcTagListResponse>(`/inventory/storage-areas/${storageAreaId}/nfc-tags`);
    return response.data;
  },

  async linkStorageAreaNfcTag(storageAreaId: string, data: InventoryNfcTagCreate): Promise<InventoryNfcTag> {
    const response = await api.post<InventoryNfcTag>(`/inventory/storage-areas/${storageAreaId}/nfc-tags`, data);
    return response.data;
  },

  async getItemNfcTags(itemId: string): Promise<InventoryNfcTagListResponse> {
    const response = await api.get<InventoryNfcTagListResponse>(`/inventory/items/${itemId}/nfc-tags`);
    return response.data;
  },

  async linkItemNfcTag(itemId: string, data: InventoryNfcTagCreate): Promise<InventoryNfcTag> {
    const response = await api.post<InventoryNfcTag>(`/inventory/items/${itemId}/nfc-tags`, data);
    return response.data;
  },

  async updateNfcTag(tagId: string, data: InventoryNfcTagUpdate): Promise<InventoryNfcTag> {
    const response = await api.patch<InventoryNfcTag>(`/inventory/nfc-tags/${tagId}`, data);
    return response.data;
  },

  async unlinkNfcTag(tagId: string): Promise<void> {
    await api.delete(`/inventory/nfc-tags/${tagId}`);
  },

  // The department-wide tag register. Items, storage areas and compartments.
  async getNfcRegister(
    filters: InventoryNfcRegisterFilters,
    limit: number,
    offset: number
  ): Promise<InventoryNfcRegisterList> {
    const response = await api.get<InventoryNfcRegisterList>('/inventory/nfc-tags', {
      params: { ...filters, limit, offset },
    });
    // An empty register reads as "no tags", so a bad body fails instead.
    return {
      items: expectArray(response.data?.items, 'NFC tag register'),
      total: typeof response.data?.total === 'number' ? response.data.total : 0,
    };
  },

  async exportNfcRegister(filters: InventoryNfcRegisterFilters): Promise<Blob> {
    const response = await api.get<Blob>('/inventory/nfc-tags/export', { params: filters, responseType: 'blob' });
    return response.data;
  },

  async bulkUpdateNfcTagStatus(
    tagIds: string[],
    status: InventoryNfcTagStatus
  ): Promise<InventoryNfcTagBulkStatusResponse> {
    const response = await api.post<InventoryNfcTagBulkStatusResponse>('/inventory/nfc-tags/bulk-status', {
      tag_ids: tagIds,
      status,
    });
    return {
      updated: expectArray(response.data?.updated, 'bulk tag update'),
      failed: asArray(response.data?.failed),
    };
  },

  async getNfcMoveTargets(kind: InventoryNfcTagKind, search: string): Promise<InventoryNfcMoveTarget[]> {
    const response = await api.get<{ items: InventoryNfcMoveTarget[] }>('/inventory/nfc-tags/move-targets', {
      params: { kind, search: search.trim() || undefined },
    });
    return asArray(response.data?.items);
  },

  async moveNfcTag(tagId: string, target: InventoryNfcTagMove): Promise<InventoryNfcTag> {
    const response = await api.post<InventoryNfcTag>(`/inventory/nfc-tags/${tagId}/move`, target);
    return response.data;
  },

  async createNfcAudit(data: InventoryNfcAuditCreate): Promise<InventoryNfcAuditDetail> {
    const response = await api.post<InventoryNfcAuditDetail>('/inventory/nfc/audits', data);
    return { ...response.data, items: expectArray(response.data?.items, 'shelf audit') };
  },

  async getNfcAudits(params?: {
    storage_area_id?: string | undefined;
    limit?: number | undefined;
  }): Promise<InventoryNfcAuditListResponse> {
    const response = await api.get<InventoryNfcAuditListResponse>('/inventory/nfc/audits', { params });
    // A history list: rendering nothing beats a dead page.
    const items = asArray(response.data?.items);
    return { items, total: items.length };
  },

  async getNfcAudit(auditId: string): Promise<InventoryNfcAuditDetail> {
    const response = await api.get<InventoryNfcAuditDetail>(`/inventory/nfc/audits/${auditId}`);
    return { ...response.data, items: expectArray(response.data?.items, 'shelf audit') };
  },

  async applyNfcAudit(auditId: string, itemIds: string[]): Promise<InventoryNfcAuditDetail> {
    const response = await api.post<InventoryNfcAuditDetail>(`/inventory/nfc/audits/${auditId}/apply`, {
      item_ids: itemIds,
    });
    return { ...response.data, items: expectArray(response.data?.items, 'shelf audit') };
  },

  /** A member ID card tapped at the quartermaster's phone. POST so the serial stays out of access logs. */
  async resolveNfcMember(data: InventoryNfcResolveRequest): Promise<InventoryNfcMember> {
    const response = await api.post<InventoryNfcMember>('/inventory/nfc/resolve-member', data);
    return response.data;
  },

  async getUntaggedItems(params?: {
    search?: string | undefined;
    category_id?: string | undefined;
    limit?: number | undefined;
  }): Promise<InventoryNfcUntaggedListResponse> {
    const response = await api.get<InventoryNfcUntaggedListResponse>('/inventory/nfc/untagged', { params });
    // An empty list here is a claim ("every item is tagged"), so a bad body fails.
    const items = expectArray(response.data?.items, 'untagged items');
    return { items, total: items.length };
  },

  async getAuditSchedule(params?: { due_only?: boolean | undefined }): Promise<InventoryAuditScheduleListResponse> {
    const response = await api.get<InventoryAuditScheduleListResponse>('/inventory/nfc/audit-schedule', { params });
    // The schedule list is a view of what is due, not a claim that nothing
    // is: a bad body shows no rows rather than taking the page down.
    const items = asArray(response.data?.items);
    return { items, total: items.length };
  },

  /** `null` takes the area off the schedule. */
  async setAuditSchedule(
    storageAreaId: string,
    auditFrequency: InventoryAuditFrequency | null
  ): Promise<InventoryAuditScheduleRow> {
    const response = await api.put<InventoryAuditScheduleRow>(
      `/inventory/storage-areas/${storageAreaId}/audit-schedule`,
      { audit_frequency: auditFrequency }
    );
    return response.data;
  },

  // Self-service kiosk. Every call carries what was read off the member's
  // card; the kiosk never names a member itself.
  async kioskIdentify(card: InventoryNfcResolveRequest): Promise<KioskIdentifyResponse> {
    const response = await api.post<KioskIdentifyResponse>('/inventory/kiosk/identify', { card });
    return { ...response.data, loans: asArray(response.data?.loans) };
  },

  async kioskPreview(data: KioskItemRequest): Promise<KioskPreviewResponse> {
    const response = await api.post<KioskPreviewResponse>('/inventory/kiosk/preview', data);
    return response.data;
  },

  async kioskCheckout(data: KioskItemRequest): Promise<KioskActionResponse> {
    const response = await api.post<KioskActionResponse>('/inventory/kiosk/checkout', data);
    return response.data;
  },

  async kioskReturn(data: KioskReturnRequest): Promise<KioskActionResponse> {
    const response = await api.post<KioskActionResponse>('/inventory/kiosk/return', data);
    return response.data;
  },

  // Not-seen report — not gated by the NFC switch.
  async getNotSeenReport(params?: NotSeenFilters): Promise<NotSeenReport> {
    const response = await api.get<NotSeenReport>('/inventory/not-seen', { params });
    // An empty list here is a claim ("every item has been seen"), so a bad body fails.
    return { ...response.data, items: expectArray(response.data?.items, 'not-seen report') };
  },

  async exportNotSeenReport(params?: Omit<NotSeenFilters, 'limit'>): Promise<Blob> {
    const response = await api.get<Blob>('/inventory/not-seen/export', { params, responseType: 'blob' });
    return response.data;
  },

  async distributeItems(data: DistributeItemsRequest): Promise<DistributeItemsResponse> {
    const response = await postOnce<DistributeItemsResponse>('/inventory/distribute-items', data);
    return response.data;
  },

  async transferItem(data: InventoryTransferRequest): Promise<InventoryTransferResponse> {
    const response = await api.post<InventoryTransferResponse>('/inventory/transfer', data);
    return response.data;
  },

  async batchReturn(data: BatchReturnRequest): Promise<BatchReturnResponse> {
    const response = await postOnce<BatchReturnResponse>('/inventory/batch-return', data);
    return response.data;
  },

  async generateBarcodeLabels(
    itemIds: string[],
    labelFormat: string = 'letter',
    customWidth?: number,
    customHeight?: number,
    autoRotate?: boolean,
    extraLines?: string[],
    // symbology defaults to Code 128 and startPosition to the top of a sheet
    // on the server; a roll ignores startPosition.
    options: { symbology?: Symbology; startPosition?: number } = {}
  ): Promise<{ blob: Blob; autoPopulated: number }> {
    const response = await api.post<Blob>(
      '/inventory/labels/generate',
      {
        item_ids: itemIds,
        label_format: labelFormat,
        custom_width: customWidth,
        custom_height: customHeight,
        auto_rotate: autoRotate,
        extra_lines: extraLines && extraLines.length > 0 ? extraLines : undefined,
        symbology: options.symbology,
        start_position: options.startPosition,
      },
      {
        responseType: 'blob',
      }
    );
    const autoPopulated = parseInt((response.headers?.['x-barcodes-auto-populated'] as string) ?? '0', 10);
    return { blob: response.data, autoPopulated: isNaN(autoPopulated) ? 0 : autoPopulated };
  },

  /** The organization's saved label print setups. */
  async getLabelSetups(): Promise<LabelSetup[]> {
    const response = await api.get<LabelSetup[]>('/inventory/label-setups');
    return response.data;
  },

  /** Save a setup for the whole organization, replacing one of the same name. */
  async saveLabelSetup(setup: LabelSetupSave): Promise<LabelSetup[]> {
    const response = await api.post<LabelSetup[]>('/inventory/label-setups', setup);
    return response.data;
  },

  async deleteLabelSetup(setupId: string): Promise<LabelSetup[]> {
    const response = await api.delete<LabelSetup[]>(`/inventory/label-setups/${setupId}`);
    return response.data;
  },

  /** File scanned items under a storage area (shelf put-away). At most 500 per call. */
  async putAwayItems(areaId: string, itemIds: string[]): Promise<PutAwayResult> {
    const response = await api.post<PutAwayResult>(`/inventory/storage-areas/${areaId}/put-away`, {
      item_ids: itemIds,
    });
    return response.data;
  },

  /** Record that labels printed correctly for these items (after the user confirms). */
  async markLabelsPrinted(itemIds: string[]): Promise<{ marked: number }> {
    const response = await api.post<{ marked: number }>('/inventory/labels/mark-printed', { item_ids: itemIds });
    return response.data;
  },

  // Label-printer preset remembered per the user's highest-priority position
  // (so a role's printer choice follows whoever fills it, on any computer).
  async getLabelPreset(): Promise<{
    preset: string | null;
    custom_width?: number | null;
    custom_height?: number | null;
    symbology?: Symbology | null;
    extra_lines?: string[] | null;
    position_id?: string | null;
  }> {
    const response = await api.get<{
      preset: string | null;
      custom_width?: number | null;
      custom_height?: number | null;
      symbology?: Symbology | null;
      extra_lines?: string[] | null;
      position_id?: string | null;
    }>('/inventory/label-preset');
    return response.data;
  },

  async setLabelPreset(data: {
    preset: string;
    custom_width?: number;
    custom_height?: number;
    symbology?: Symbology;
    // Omitted leaves the position's saved lines alone.
    extra_lines?: string[];
  }): Promise<{ preset: string | null; position_id?: string | null }> {
    const response = await api.put<{ preset: string | null; position_id?: string | null }>(
      '/inventory/label-preset',
      data
    );
    return response.data;
  },

  async updateCategory(categoryId: string, data: Partial<InventoryCategoryCreate>): Promise<InventoryCategory> {
    const response = await api.patch<InventoryCategory>(`/inventory/categories/${categoryId}`, data);
    return response.data;
  },

  // The full filter and sort surface of `getItems`, minus the paging and the
  // display-only groupings, so the file can be exactly the list it was
  // exported from.
  async exportItemsCsv(params?: {
    category_id?: string | undefined;
    status?: string | undefined;
    condition?: string | undefined;
    item_type?: string | undefined;
    location_id?: string | undefined;
    unassigned_location?: boolean | undefined;
    storage_area_id?: string | undefined;
    vendor_id?: string | undefined;
    low_stock?: boolean | undefined;
    low_stock_categories?: boolean | undefined;
    search?: string | undefined;
    size?: string | undefined;
    color?: string | undefined;
    style?: string | undefined;
    active_only?: boolean | undefined;
    label_printed?: boolean | undefined;
    sort_by?: string | undefined;
    sort_order?: string | undefined;
  }): Promise<Blob> {
    const response = await api.get<Blob>('/inventory/items/export', { params, responseType: 'blob' });
    return response.data;
  },

  async downloadImportTemplate(): Promise<Blob> {
    const response = await api.get<Blob>('/inventory/items/import-template', { responseType: 'blob' });
    return response.data;
  },

  /**
   * Import a CSV of items. With `dryRun`, nothing is created: the server checks
   * every row the way the import would and returns the same report, which the
   * preview shows before the officer presses Import (W43-5).
   */
  async importItemsCsv(file: File, options: { dryRun?: boolean | undefined } = {}): Promise<InventoryImportResult> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<InventoryImportResult>('/inventory/items/import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      ...(options.dryRun ? { params: { dry_run: true } } : {}),
    });
    return response.data;
  },

  /**
   * The gear a member may request, grouped into products with their sizes.
   *
   * Separate from `getItems`, which is the quartermaster's flat catalog: this
   * one collapses size variants, matches a search against the category and
   * variant-group names, and keeps out-of-stock variants in the list.
   */
  async getRequestableCatalog(params?: {
    search?: string | undefined;
    category_id?: string | undefined;
    limit?: number | undefined;
  }): Promise<RequestableCatalogResponse> {
    const response = await api.get<RequestableCatalogResponse>('/inventory/requestable-catalog', { params });
    return { products: asArray(response.data?.products), categories: asArray(response.data?.categories) };
  },

  // Equipment requests
  async createEquipmentRequest(data: {
    item_name: string;
    item_id?: string | undefined;
    category_id?: string | undefined;
    quantity?: number;
    requested_duration: 'temporary' | 'ongoing';
    requested_size?: string | undefined;
    priority?: RequestPriorityLiteral;
    reason?: string | undefined;
  }): Promise<{ id: string; item_name: string; status: string; message: string }> {
    const response = await api.post<{ id: string; item_name: string; status: string; message: string }>(
      '/inventory/requests',
      data
    );
    return response.data;
  },

  async getEquipmentRequests(params?: {
    status?: string;
    mine_only?: boolean;
    skip?: number;
    limit?: number;
  }): Promise<{ requests: EquipmentRequestItem[]; total: number; skip: number; limit: number }> {
    const response = await api.get<{ requests: EquipmentRequestItem[]; total: number; skip: number; limit: number }>(
      '/inventory/requests',
      {
        params,
      }
    );
    return response.data;
  },

  /**
   * The rows this request may be fulfilled with, judged by the backend.
   *
   * Separate from `getItems` because the picker needs the same verdicts the
   * fulfilment itself will apply — issuable count, stock size, whether the
   * requested size is on hand — and a browser copy of those rules drifted from
   * the service twice. It is also the only answer that holds on a catalog
   * larger than one page: a client that fetched 500 of 900 rows cannot tell
   * "nothing on hand" from "not on this page".
   */
  async getFulfillmentOptions(
    requestId: string,
    params?: {
      search?: string | undefined;
      include_incompatible?: boolean | undefined;
      limit?: number | undefined;
      quantity?: number | undefined;
    }
  ): Promise<FulfillmentOptionsResponse> {
    const response = await api.get<FulfillmentOptionsResponse>(`/inventory/requests/${requestId}/fulfillment-options`, {
      params,
    });
    return {
      request_id: response.data?.request_id ?? requestId,
      requested_size: response.data?.requested_size ?? null,
      quantity: response.data?.quantity ?? 1,
      suggested_item_id: response.data?.suggested_item_id ?? null,
      requested_size_available: response.data?.requested_size_available ?? false,
      can_fulfill_now: response.data?.can_fulfill_now ?? false,
      truncated: response.data?.truncated ?? false,
      options: asArray<FulfillmentOption>(response.data?.options),
    };
  },

  async reviewEquipmentRequest(
    requestId: string,
    data: { status: string; review_notes?: string | undefined; notify_member?: boolean | undefined }
  ): Promise<{ id: string; status: string; message: string }> {
    const response = await api.put<{ id: string; status: string; message: string }>(
      `/inventory/requests/${requestId}/review`,
      data
    );
    return response.data;
  },

  async fulfillEquipmentRequest(
    requestId: string,
    data: {
      fulfillment_type: 'checkout' | 'assignment' | 'issuance';
      item_id?: string | undefined;
      quantity?: number | undefined;
      expected_return_at?: string | undefined;
      override_allowance?: boolean;
      substitution_override_reason?: string | undefined;
    }
  ): Promise<{
    id: string;
    status: string;
    fulfillment_type: string | null;
    fulfillment_reference_id: string | null;
    message: string;
  }> {
    const response = await api.put<{
      id: string;
      status: string;
      fulfillment_type: string | null;
      fulfillment_reference_id: string | null;
      message: string;
    }>(`/inventory/requests/${requestId}/fulfill`, data);
    return response.data;
  },

  // Write-off requests
  async getWriteOffRequests(params?: { status?: string }): Promise<WriteOffRequestItem[]> {
    const response = await api.get<WriteOffRequestItem[]>('/inventory/write-offs', { params });
    return asArray(response.data);
  },

  async createWriteOffRequest(data: {
    item_id: string;
    reason: string;
    description: string;
  }): Promise<WriteOffRequestItem> {
    const response = await api.post<WriteOffRequestItem>('/inventory/write-offs', data);
    return response.data;
  },

  async reviewWriteOff(
    writeOffId: string,
    data: {
      status: string;
      review_notes: string;
      acknowledgement?: boolean;
      expected_item_status?: string | undefined;
      expected_holder_signature?: string | undefined;
    }
  ): Promise<{ id: string; status: string; message: string }> {
    const response = await api.put<{ id: string; status: string; message: string }>(
      `/inventory/write-offs/${writeOffId}/review`,
      data
    );
    return response.data;
  },

  // --- NFPA Compliance ---

  async getNFPACompliance(itemId: string): Promise<NFPACompliance> {
    const response = await api.get<NFPACompliance>(`/inventory/items/${itemId}/nfpa-compliance`);
    return response.data;
  },

  async createNFPACompliance(itemId: string, data: NFPACompliancePayload): Promise<NFPACompliance> {
    const response = await api.post<NFPACompliance>(`/inventory/items/${itemId}/nfpa-compliance`, data);
    return response.data;
  },

  async updateNFPACompliance(itemId: string, data: NFPACompliancePayload): Promise<NFPACompliance> {
    const response = await api.patch<NFPACompliance>(`/inventory/items/${itemId}/nfpa-compliance`, data);
    return response.data;
  },

  async getExposureRecords(itemId: string): Promise<NFPAExposureRecord[]> {
    const response = await api.get<NFPAExposureRecord[]>(`/inventory/items/${itemId}/exposures`);
    return asArray(response.data);
  },

  async completeExposureDecon(
    itemId: string,
    exposureId: string,
    data: { decon_completed_date: string; decon_method?: string | undefined }
  ): Promise<NFPAExposureRecord> {
    const response = await api.post<NFPAExposureRecord>(
      `/inventory/items/${itemId}/exposures/${exposureId}/decon`,
      data
    );
    return response.data;
  },

  async createExposureRecord(
    itemId: string,
    data: Omit<NFPAExposureRecord, 'id' | 'item_id' | 'organization_id' | 'created_at' | 'updated_at'>
  ): Promise<NFPAExposureRecord> {
    const response = await api.post<NFPAExposureRecord>(`/inventory/items/${itemId}/exposures`, data);
    return response.data;
  },

  async getNFPASummary(): Promise<NFPASummary> {
    const response = await api.get<NFPASummary>('/inventory/nfpa/summary');
    return response.data;
  },

  async getNFPARetirementDue(daysAhead = 180): Promise<{ items: NFPARetirementDueItem[]; total: number }> {
    const response = await api.get<{ items: NFPARetirementDueItem[]; total: number }>(
      '/inventory/nfpa/retirement-due',
      { params: { days_ahead: daysAhead } }
    );
    return response.data;
  },

  // Charge management
  async getCharges(chargeStatus?: string): Promise<ChargeManagementResponse> {
    const response = await api.get<ChargeManagementResponse>('/inventory/charges', {
      params: chargeStatus ? { charge_status: chargeStatus } : undefined,
      // What a member owes is changed by other officers, and a charge that
      // changed underneath is re-read right after the refusal says so.
      _skipCache: true,
    });
    // "No charges" is a statement about what members owe, so an unreadable
    // body must surface as a failed load rather than an empty ledger.
    return { ...response.data, items: expectArray(response.data?.items, 'charges') };
  },

  // Return requests
  async createReturnRequest(data: {
    return_type: 'assignment' | 'issuance' | 'checkout';
    item_id: string;
    assignment_id?: string | undefined;
    issuance_id?: string | undefined;
    checkout_id?: string | undefined;
    quantity_returning?: number | undefined;
    reported_condition?: string | undefined;
    member_notes?: string | undefined;
  }): Promise<ReturnRequestItem> {
    const response = await api.post<ReturnRequestItem>('/inventory/return-requests', data);
    return response.data;
  },

  async getReturnRequests(params?: {
    status?: string | undefined;
    mine_only?: boolean | undefined;
  }): Promise<ReturnRequestItem[]> {
    const response = await api.get<ReturnRequestItem[]>('/inventory/return-requests', { params });
    return asArray(response.data);
  },

  async reviewReturnRequest(
    requestId: string,
    data: {
      // 'inspected' completes a notice a direct return already received (W39-5).
      status: 'received' | 'denied' | 'inspected';
      review_notes?: string | undefined;
      observed_condition?: string | undefined;
      verified_identifier?: string | undefined;
      received_quantity?: number | undefined;
      follow_up?: 'auto' | 'none' | 'maintenance' | 'charge_review' | 'write_off' | undefined;
    }
  ): Promise<{ id: string; status: string; message: string }> {
    const response = await api.put<{ id: string; status: string; message: string }>(
      `/inventory/return-requests/${requestId}/review`,
      data
    );
    return response.data;
  },

  // Reorder Requests
  async getReorderRequests(params?: {
    status?: string | undefined;
    urgency?: string | undefined;
    search?: string | undefined;
  }): Promise<ReorderRequest[]> {
    const response = await api.get<ReorderRequest[]>('/inventory/reorder-requests', { params });
    return asArray(response.data);
  },

  async createReorderRequest(data: ReorderRequestCreate): Promise<ReorderRequest> {
    const response = await api.post<ReorderRequest>('/inventory/reorder-requests', data);
    return response.data;
  },

  async updateReorderRequest(id: string, data: ReorderRequestUpdate): Promise<ReorderRequest> {
    const response = await api.patch<ReorderRequest>(`/inventory/reorder-requests/${id}`, data);
    return response.data;
  },

  async transitionReorderRequest(
    id: string,
    data: import('./eventServices').ReorderTransition
  ): Promise<ReorderRequest> {
    const response = await api.post<ReorderRequest>(`/inventory/reorder-requests/${id}/transition`, data);
    return response.data;
  },

  async receiveReorderStock(id: string, data: import('./eventServices').ReorderReceiptCreate): Promise<ReorderRequest> {
    const response = await api.post<ReorderRequest>(`/inventory/reorder-requests/${id}/receipts`, data);
    return response.data;
  },

  async deleteReorderRequest(id: string): Promise<void> {
    await api.delete(`/inventory/reorder-requests/${id}`);
  },

  // Vendors
  async getVendors(params?: {
    search?: string | undefined;
    active_only?: boolean | undefined;
  }): Promise<InventoryVendor[]> {
    const response = await api.get<InventoryVendor[]>('/inventory/vendors', { params });
    return asArray(response.data);
  },

  async createVendor(data: InventoryVendorCreate): Promise<InventoryVendor> {
    const response = await api.post<InventoryVendor>('/inventory/vendors', data);
    return response.data;
  },

  async updateVendor(vendorId: string, data: InventoryVendorUpdate): Promise<InventoryVendor> {
    const response = await api.patch<InventoryVendor>(`/inventory/vendors/${vendorId}`, data);
    return response.data;
  },

  /** Deactivates the vendor; its items and reorder history keep pointing at it. */
  async deactivateVendor(vendorId: string): Promise<void> {
    await api.delete(`/inventory/vendors/${vendorId}`);
  },

  async addVendorContact(vendorId: string, data: InventoryVendorContactCreate): Promise<InventoryVendorContact> {
    const response = await api.post<InventoryVendorContact>(`/inventory/vendors/${vendorId}/contacts`, data);
    return response.data;
  },

  async updateVendorContact(
    vendorId: string,
    contactId: string,
    data: InventoryVendorContactUpdate
  ): Promise<InventoryVendorContact> {
    const response = await api.patch<InventoryVendorContact>(
      `/inventory/vendors/${vendorId}/contacts/${contactId}`,
      data
    );
    return response.data;
  },

  async deleteVendorContact(vendorId: string, contactId: string): Promise<void> {
    await api.delete(`/inventory/vendors/${vendorId}/contacts/${contactId}`);
  },

  /** Supplier names on rows that were never attached to a vendor. */
  async getUnlinkedVendorNames(): Promise<UnlinkedVendorName[]> {
    const response = await api.get<UnlinkedVendorName[]>('/inventory/vendors/unlinked-names');
    return asArray(response.data);
  },

  /** Point every row carrying `name` at this vendor. */
  async attachVendorName(vendorId: string, name: string): Promise<VendorAttachNameResult> {
    const response = await api.post<VendorAttachNameResult>(`/inventory/vendors/${vendorId}/attach-name`, { name });
    return response.data;
  },

  /** Fold `sourceVendorId` into `vendorId`; the duplicate is removed. */
  async mergeVendors(vendorId: string, sourceVendorId: string): Promise<VendorMergeResult> {
    const response = await api.post<VendorMergeResult>(`/inventory/vendors/${vendorId}/merge`, {
      source_vendor_id: sourceVendorId,
    });
    return response.data;
  },

  // Variant Groups
  async getVariantGroups(activeOnly = true): Promise<ItemVariantGroup[]> {
    const response = await api.get<ItemVariantGroup[]>('/inventory/variant-groups', {
      params: { active_only: activeOnly },
    });
    return asArray(response.data);
  },

  async getVariantGroup(id: string): Promise<ItemVariantGroup> {
    const response = await api.get<ItemVariantGroup>(`/inventory/variant-groups/${id}`);
    return response.data;
  },

  async createVariantGroup(data: ItemVariantGroupCreate): Promise<ItemVariantGroup> {
    const response = await api.post<ItemVariantGroup>('/inventory/variant-groups', data);
    return response.data;
  },

  async updateVariantGroup(
    id: string,
    data: Partial<ItemVariantGroupCreate> & { active?: boolean }
  ): Promise<ItemVariantGroup> {
    const response = await api.patch<ItemVariantGroup>(`/inventory/variant-groups/${id}`, data);
    return response.data;
  },

  // Equipment Kits
  async getEquipmentKits(activeOnly = true): Promise<EquipmentKit[]> {
    const response = await api.get<EquipmentKit[]>('/inventory/kits', {
      params: { active_only: activeOnly },
    });
    return asArray(response.data);
  },

  async getEquipmentKit(id: string): Promise<EquipmentKit> {
    const response = await api.get<EquipmentKit>(`/inventory/kits/${id}`);
    return response.data;
  },

  async createEquipmentKit(data: EquipmentKitCreate): Promise<EquipmentKit> {
    const response = await api.post<EquipmentKit>('/inventory/kits', data);
    return response.data;
  },

  async updateEquipmentKit(
    id: string,
    data: Partial<EquipmentKitCreate> & { active?: boolean }
  ): Promise<EquipmentKit> {
    const response = await api.patch<EquipmentKit>(`/inventory/kits/${id}`, data);
    return response.data;
  },

  async getKitProductOptions(): Promise<KitProductOption[]> {
    const response = await api.get<KitProductOption[]>('/inventory/kits/product-options');
    return asArray(response.data);
  },

  async getKitIssuePlan(kitId: string, userId: string): Promise<KitIssuePlan> {
    const response = await api.get<KitIssuePlan>(`/inventory/kits/${kitId}/issue-plan`, {
      params: { user_id: userId },
    });
    return response.data;
  },

  /**
   * `selections` maps a kit line id to the inventory row chosen for it — the
   * quartermaster's size override. Lines left out use the member's size.
   */
  async issueKitToMember(
    kitId: string,
    userId: string,
    selections?: Record<string, string>,
    /** Optional lines this member does not need. */
    skippedLines: string[] = []
  ): Promise<{ message: string; items_issued: number; lines_left_out?: string[] }> {
    const url = `/inventory/kits/${kitId}/issue/${userId}`;
    const response = await postOnce<{ message: string; items_issued: number; lines_left_out?: string[] }>(url, {
      selections: selections ?? {},
      skipped_lines: skippedLines,
    });
    return response.data;
  },

  // Member Size Preferences
  /** A member's sizes, read by themselves or a quartermaster, or null when none are saved. */
  async getMemberSizePreferences(userId: string): Promise<MemberSizePreferences | null> {
    try {
      // 200 with a null body when the member has saved none; see getMySizePreferences.
      const response = await api.get<MemberSizePreferences | null>(`/inventory/members/${userId}/size-preferences`);
      return response.data ?? null;
    } catch (err: unknown) {
      // An older backend answers 404 for the same case during a rolling upgrade.
      if (err instanceof AxiosError && err.response?.status === 404) return null;
      throw err;
    }
  },

  async upsertMemberSizePreferences(userId: string, data: MemberSizePreferencesCreate): Promise<MemberSizePreferences> {
    const response = await api.put<MemberSizePreferences>(`/inventory/members/${userId}/size-preferences`, data);
    return response.data;
  },

  /** The signed-in member's own sizes, or null when they have saved none. */
  async getMySizePreferences(): Promise<MemberSizePreferences | null> {
    try {
      // The endpoint answers 200 with a null body for a member with no sizes
      // saved. It used to answer 404, which logged a failed request on a
      // normal first opening of My Sizes.
      const response = await api.get<MemberSizePreferences | null>('/inventory/my/size-preferences');
      return response.data ?? null;
    } catch (err: unknown) {
      // Still read as "none saved": a backend from before the change answers
      // 404, and a frontend can reach one during a rolling upgrade.
      if (err instanceof AxiosError && err.response?.status === 404) return null;
      throw err;
    }
  },

  async upsertMySizePreferences(data: MemberSizePreferencesCreate): Promise<MemberSizePreferences> {
    const response = await api.put<MemberSizePreferences>('/inventory/my/size-preferences', data);
    return response.data;
  },

  // Stock lots (ready replacement stock: lot # + expiration + quantity)
  /** `fresh` reads past the client cache: after a conflict, the cached count is the one just refused. */
  async getItemLots(itemId: string, options?: { fresh?: boolean }): Promise<InventoryLot[]> {
    const url = `/inventory/items/${itemId}/lots`;
    const response = options?.fresh
      ? await api.get<InventoryLot[]>(url, { _skipCache: true })
      : await api.get<InventoryLot[]>(url);
    return asArray(response.data);
  },

  /** Every change to the item's on-hand stock, newest first. */
  async getStockMovements(itemId: string, params: { skip: number; limit: number }): Promise<StockMovementPage> {
    const response = await api.get<StockMovementPage>(`/inventory/items/${itemId}/stock-movements`, { params });
    return response.data;
  },

  async addItemLot(itemId: string, data: InventoryLotCreate): Promise<InventoryLot> {
    const response = await postOnce<InventoryLot>(`/inventory/items/${itemId}/lots`, data);
    return response.data;
  },

  /**
   * Receive a delivery in one pass — one dated lot per item line.
   *
   * All or nothing on the server: a partly-applied delivery leaves the officer
   * unable to tell which lines landed, and re-entering it would double-count.
   */
  async addLotsBulk(entries: InventoryLotBulkEntry[]): Promise<InventoryLot[]> {
    const response = await postOnce<InventoryLot[]>('/inventory/lots/bulk', { entries });
    return asArray(response.data);
  },

  async updateItemLot(lotId: string, data: InventoryLotUpdate): Promise<InventoryLot> {
    const response = await api.patch<InventoryLot>(`/inventory/lots/${lotId}`, data);
    return response.data;
  },

  async deleteItemLot(lotId: string): Promise<void> {
    await api.delete(`/inventory/lots/${lotId}`);
  },

  async getExpiringLots(daysAhead = 30): Promise<ExpiringLot[]> {
    const response = await api.get<ExpiringLot[]>('/inventory/lots/expiring', {
      params: { days_ahead: daysAhead },
    });
    return asArray(response.data);
  },
};
