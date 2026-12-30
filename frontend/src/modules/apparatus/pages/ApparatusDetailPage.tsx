/**
 * Apparatus Detail Page
 *
 * Thin orchestrator that manages tab state, tab-specific data loading,
 * and renders the header, tab bar, and active tab component.
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import toast from 'react-hot-toast';
import { Truck, Wrench, Fuel, Users, Package, FileText, AlertTriangle, Info, Shield } from 'lucide-react';
import { useApparatusStore } from '../store/apparatusStore';
import { ApparatusDetailHeader } from '../components/ApparatusDetailHeader';
import { ApparatusOverviewTab } from '../components/ApparatusOverviewTab';
import { MaintenanceTab } from '../components/MaintenanceTab';
import { FuelLogsTab } from '../components/FuelLogsTab';
import { OperatorsTab } from '../components/OperatorsTab';
import { EquipmentTab } from '../components/EquipmentTab';
import { DocumentsTab } from '../components/DocumentsTab';
import { NfpaComplianceTab } from '../components/NfpaComplianceTab';
import { useApparatusNfpaSettings } from '../hooks/useApparatusNfpaSettings';
import type { ApparatusMaintenance, ApparatusFuelLog, ApparatusOperator, ApparatusEquipment } from '../types';
import {
  apparatusMaintenanceService,
  apparatusFuelLogService,
  apparatusOperatorService,
  apparatusEquipmentService,
} from '../services/api';
import { useTimezone } from '../../../hooks/useTimezone';

const TAB_IDS = ['overview', 'maintenance', 'fuel', 'operators', 'equipment', 'documents', 'nfpa'] as const;
type TabType = (typeof TAB_IDS)[number];

// The most one request may ask for. At the server's default of 100 a busy
// rig's older fuel and service records dropped off with nothing to say so.
const TAB_RECORD_LIMIT = 1000;

export const ApparatusDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [maintenanceRecords, setMaintenanceRecords] = useState<ApparatusMaintenance[]>([]);
  const [fuelLogs, setFuelLogs] = useState<ApparatusFuelLog[]>([]);
  const [operators, setOperators] = useState<ApparatusOperator[]>([]);
  const [equipment, setEquipment] = useState<ApparatusEquipment[]>([]);
  const [loadingTab, setLoadingTab] = useState(false);
  // The tab whose records failed to load, so it says so rather than drawing
  // its empty state and inviting a duplicate entry (AP2-38).
  const [failedTab, setFailedTab] = useState<TabType | null>(null);

  const tz = useTimezone();
  const { enabled: nfpaEnabled } = useApparatusNfpaSettings();
  // Only the newest tab's request may write: a slow one answering after the
  // member moved on would clear the new tab's spinner over an empty list.
  const tabRequest = useRef(0);

  const {
    currentApparatus,
    types,
    statuses,
    isLoading,
    error,
    fetchApparatus,
    reloadApparatus,
    fetchTypes,
    fetchStatuses,
    clearError,
  } = useApparatusStore();

  // Only for a department that tracks NFPA compliance, on an apparatus with
  // tracking turned on.
  const showNfpa = Boolean(nfpaEnabled && currentApparatus?.nfpaTrackingEnabled);
  // Read from the address, so Back returns to the last tab. One this page does
  // not have, or no longer shows, opens the Overview rather than nothing.
  const requestedTab = TAB_IDS.find((tab) => tab === searchParams.get('tab')) ?? 'overview';
  const activeTab: TabType = requestedTab === 'nfpa' && !showNfpa ? 'overview' : requestedTab;

  useEffect(() => {
    if (!id) return;

    void fetchTypes();
    void fetchStatuses();
    void fetchApparatus(id);
  }, [id, fetchApparatus, fetchTypes, fetchStatuses]);

  const loadTabData = useCallback(
    async (tab: TabType) => {
      const request = ++tabRequest.current;
      if (!id || !currentApparatus) return;
      // Overview, Documents and NFPA load their own data.
      if (tab === 'overview' || tab === 'documents' || tab === 'nfpa') return;

      setLoadingTab(true);
      setFailedTab(null);
      try {
        switch (tab) {
          case 'maintenance': {
            const maint = await apparatusMaintenanceService.getMaintenanceRecords({
              apparatusId: id,
              limit: TAB_RECORD_LIMIT,
            });
            if (request !== tabRequest.current) return;
            setMaintenanceRecords(maint);
            break;
          }
          case 'fuel': {
            const fuel = await apparatusFuelLogService.getFuelLogs({ apparatusId: id, limit: TAB_RECORD_LIMIT });
            if (request !== tabRequest.current) return;
            setFuelLogs(fuel);
            break;
          }
          case 'operators': {
            const ops = await apparatusOperatorService.getOperators({
              apparatusId: id,
              // One made inactive stays on the list, badged: it still holds the
              // member's place, and Add Operator refuses them a second one.
              includeInactive: true,
              limit: TAB_RECORD_LIMIT,
            });
            if (request !== tabRequest.current) return;
            setOperators(ops);
            break;
          }
          case 'equipment': {
            const equip = await apparatusEquipmentService.getEquipment({ apparatusId: id, limit: TAB_RECORD_LIMIT });
            if (request !== tabRequest.current) return;
            setEquipment(equip);
            break;
          }
        }
      } catch {
        if (request === tabRequest.current) setFailedTab(tab);
      } finally {
        if (request === tabRequest.current) setLoadingTab(false);
      }
    },
    [id, currentApparatus]
  );

  // Load tab-specific data
  useEffect(() => {
    void loadTabData(activeTab);
  }, [activeTab, loadTabData]);

  const handleTabRefresh = useCallback(() => {
    void loadTabData(activeTab);
  }, [activeTab, loadTabData]);

  // A fuel log's mileage and hours readings move the vehicle's own figures up
  // on the server, so the vehicle is re-read as well as the list.
  const handleFuelLogSaved = useCallback(() => {
    void loadTabData('fuel');
    if (!id) return;
    reloadApparatus(id).catch(() => {
      toast.error(
        "The fuel log is saved, but the vehicle's mileage and hours could not be refreshed. Reopen the vehicle to see them."
      );
    });
  }, [id, loadTabData, reloadApparatus]);

  const handleTabChange = (tab: TabType) => {
    if (tab === 'overview') {
      setSearchParams({});
    } else {
      setSearchParams({ tab });
    }
  };

  const getTypeById = (typeId: string) => types.find((t) => t.id === typeId);
  const getStatusById = (statusId: string) => statuses.find((s) => s.id === statusId);

  // The store keeps the last apparatus opened; it is this page's only once the
  // ids agree, and until the fetch settles it is still loading (AP2-9).
  if (isLoading || (currentApparatus?.id !== id && !error)) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="border-theme-text-primary mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-b-2"></div>
          <p className="text-theme-text-secondary">Loading apparatus...</p>
        </div>
      </div>
    );
  }

  if (!currentApparatus || currentApparatus.id !== id) {
    // A dropped connection is not a deleted apparatus.
    const isMissing = !error || /not found/i.test(error);
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <Truck className="text-theme-text-muted mx-auto mb-4 h-16 w-16" />
          <h2 className="text-theme-text-primary mb-2 text-xl font-bold">
            {isMissing ? 'Apparatus Not Found' : 'Apparatus Not Loaded'}
          </h2>
          <p className="text-theme-text-muted mb-6">
            {isMissing ? 'It may have been deleted, or the link may be wrong.' : error}
          </p>
          {!isMissing && id && (
            <button onClick={() => void fetchApparatus(id)} className="btn-secondary mr-3 px-6 py-3">
              Try Again
            </button>
          )}
          <Link to="/apparatus" className="btn-primary inline-flex items-center justify-center px-6 py-3 text-center">
            Back to Apparatus
          </Link>
        </div>
      </div>
    );
  }

  const apparatusType = currentApparatus.apparatusType || getTypeById(currentApparatus.apparatusTypeId);
  const status = currentApparatus.statusRecord || getStatusById(currentApparatus.statusId);

  const tabs: { id: TabType; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: 'Overview', icon: <Info className="h-4 w-4" /> },
    { id: 'maintenance', label: 'Maintenance', icon: <Wrench className="h-4 w-4" /> },
    { id: 'fuel', label: 'Fuel Logs', icon: <Fuel className="h-4 w-4" /> },
    { id: 'operators', label: 'Operators', icon: <Users className="h-4 w-4" /> },
    { id: 'equipment', label: 'Equipment', icon: <Package className="h-4 w-4" /> },
    { id: 'documents', label: 'Documents', icon: <FileText className="h-4 w-4" /> },
  ];
  if (showNfpa) {
    tabs.push({ id: 'nfpa', label: 'NFPA', icon: <Shield className="h-4 w-4" /> });
  }

  return (
    <div className="mx-auto max-w-7xl">
      <ApparatusDetailHeader
        currentApparatus={currentApparatus}
        status={status}
        id={id || ''}
        isArchived={currentApparatus.isArchived}
        onArchived={() => {
          if (id) void fetchApparatus(id);
        }}
      />

      {/* Error Display */}
      {error && (
        <div className="mb-6">
          <div className="flex items-center justify-between rounded-lg border border-red-500/30 bg-red-500/10 p-4">
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-5 w-5 text-red-700 dark:text-red-400" />
              <span role="alert" className="text-red-700 dark:text-red-300">
                {error}
              </span>
            </div>
            <button
              onClick={clearError}
              className="text-red-700 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div>
        <div className="segmented-group-secondary hscroll flex space-x-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => handleTabChange(tab.id)}
              className={`flex flex-1 items-center justify-center space-x-2 rounded-md px-4 py-2 transition-colors ${
                activeTab === tab.id
                  ? 'bg-red-800 text-white'
                  : 'text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-secondary'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Tab Content */}
      <div data-page-main className="mt-6">
        {failedTab === activeTab && !loadingTab && (
          <div className="alert-danger flex flex-wrap items-center gap-3" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="flex-1">These records could not be loaded.</p>
            <button
              type="button"
              onClick={() => void loadTabData(activeTab)}
              className="btn-secondary touch-target-phone"
            >
              Try again
            </button>
          </div>
        )}
        {activeTab === 'overview' && (
          <ApparatusOverviewTab
            currentApparatus={currentApparatus}
            apparatusType={apparatusType}
            timezone={tz}
            nfpaEnabled={nfpaEnabled}
            onOpenNfpa={() => handleTabChange('nfpa')}
          />
        )}

        {activeTab === 'maintenance' && failedTab !== 'maintenance' && (
          <MaintenanceTab
            maintenanceRecords={maintenanceRecords}
            loadingTab={loadingTab}
            timezone={tz}
            apparatusId={id || ''}
            onRefresh={handleTabRefresh}
          />
        )}

        {activeTab === 'fuel' && failedTab !== 'fuel' && (
          <FuelLogsTab
            fuelLogs={fuelLogs}
            loadingTab={loadingTab}
            timezone={tz}
            apparatusId={id || ''}
            onRefresh={handleFuelLogSaved}
          />
        )}

        {activeTab === 'operators' && failedTab !== 'operators' && (
          <OperatorsTab
            operators={operators}
            loadingTab={loadingTab}
            timezone={tz}
            apparatusId={id || ''}
            onRefresh={handleTabRefresh}
          />
        )}

        {activeTab === 'equipment' && failedTab !== 'equipment' && (
          <EquipmentTab
            equipment={equipment}
            loadingTab={loadingTab}
            apparatusId={id || ''}
            onRefresh={handleTabRefresh}
          />
        )}

        {activeTab === 'documents' && <DocumentsTab id={id || ''} />}

        {activeTab === 'nfpa' && showNfpa && (
          <NfpaComplianceTab
            apparatusId={id || ''}
            timezone={tz}
            onOpenMaintenance={() => handleTabChange('maintenance')}
          />
        )}
      </div>
    </div>
  );
};

export default ApparatusDetailPage;
