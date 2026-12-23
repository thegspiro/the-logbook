/**
 * FacilityDetailPage — Full-page detail view for a single facility.
 *
 * Navigated to via /facilities/:id. Shows a sidebar with section navigation
 * and a main content area that displays the active section.
 */

import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router';
import { Building2, ArrowLeft, Loader2, Archive, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import { useFacilitiesStore } from '../store/facilitiesStore';
import OverviewSection from '../components/OverviewSection';
import RoomsSection from '../components/RoomsSection';
import SystemsSection from '../components/SystemsSection';
import MaintenanceSection from '../components/MaintenanceSection';
import InspectionsSection from '../components/InspectionsSection';
import ContactsSection from '../components/ContactsSection';
import ComplianceSection from '../components/ComplianceSection';
import FilesSection from '../components/FilesSection';
import { useFacilitiesAccess } from '../hooks/useFacilitiesAccess';
import {
  AccessKeysSection,
  CapitalProjectsSection,
  InsuranceSection,
  OccupantsSection,
  ShutoffsSection,
  UtilitiesSection,
} from '../components/ExtendedFacilitySections';
import { getVisibleFacilitySections, type FacilitySectionId } from '../facilityDetailSections';
import { OperationsPageHeader } from '../../../components/operations/OperationsPageHeader';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { getErrorMessage } from '../../../utils/errorHandling';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';

export default function FacilityDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const {
    canManage,
    canCreateSubresources: canCreate,
    canEdit,
    canDelete,
    canMaintenance,
    canViewSensitive,
  } = useFacilitiesAccess();
  const {
    selectedFacility,
    isLoadingDetail,
    detailLoadError,
    facilityTypes,
    facilityStatuses,
    loadFacilityDetail,
    loadLookupData,
    archiveFacility,
    restoreFacility,
    clearSelectedFacility,
  } = useFacilitiesStore();

  // Only ever render the facility this route asks for. The store is shared, so
  // it can hold a different one on the first render — and every section, and
  // the Archive button in the header, would act on that one.
  const facility = selectedFacility && selectedFacility.id === id ? selectedFacility : null;

  const { confirm } = useConfirm();
  const [activeSection, setActiveSection] = useState<FacilitySectionId>('overview');
  const visibleSections = getVisibleFacilitySections(canViewSensitive);
  // Fall back to the overview if the active section is not permitted — the
  // sidebar never offers a hidden section, but a permission downgrade
  // mid-session must not leave a restricted section rendered.
  const section = visibleSections.some((s) => s.id === activeSection) ? activeSection : 'overview';

  useEffect(() => {
    if (id) {
      void loadFacilityDetail(id);
      void loadLookupData();
    }
    return () => clearSelectedFacility();
  }, [id, loadFacilityDetail, loadLookupData, clearSelectedFacility]);

  const handleArchive = async () => {
    if (!facility) return;
    if (
      !(await confirm({
        title: 'Archive facility',
        message: `Archive "${facility.name}"? It leaves the facilities list. Its records are kept, and someone who manages facilities can restore it.`,
        confirmLabel: 'Archive',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    try {
      await archiveFacility(facility.id);
      toast.success(`${facility.name} archived`);
      void navigate('/facilities');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to archive facility'));
    }
  };

  const handleRestore = async () => {
    if (!facility) return;
    try {
      await restoreFacility(facility.id);
      toast.success(`${facility.name} restored`);
      if (id) void loadFacilityDetail(id);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to restore facility'));
    }
  };

  if (isLoadingDetail && !facility) {
    return (
      <div className="flex items-center justify-center py-32" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (!facility && detailLoadError === 'failed') {
    // Not "not found": the server did not say the facility is gone, only that
    // this load failed, and the same request may well succeed again.
    return (
      <div className="mx-auto max-w-xl py-32">
        <LoadFailedNotice
          message="This facility could not be loaded."
          onRetry={() => {
            if (id) void loadFacilityDetail(id);
          }}
        />
        <div className="mt-4 text-center">
          <button onClick={() => void navigate('/facilities')} className="btn-secondary inline-flex items-center gap-2">
            <ArrowLeft className="h-4 w-4" /> Back to Facilities
          </button>
        </div>
      </div>
    );
  }

  if (!facility) {
    return (
      <div className="py-32 text-center">
        <Building2 className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
        <p className="text-theme-text-muted mb-4">Facility not found</p>
        <button onClick={() => void navigate('/facilities')} className="btn-primary inline-flex items-center gap-2">
          <ArrowLeft className="h-4 w-4" /> Back to Facilities
        </button>
      </div>
    );
  }

  const address = [facility.addressLine1, facility.city, facility.state, facility.zipCode].filter(Boolean).join(', ');

  return (
    <div className="mx-auto max-w-7xl space-y-0">
      <OperationsPageHeader
        icon={Building2}
        breadcrumbLabel={facility.name}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {facility.name}
            {facility.facilityType && (
              <span className="bg-theme-surface-hover text-theme-text-muted rounded-full px-2.5 py-1 text-xs">
                {facility.facilityType.name}
              </span>
            )}
            {facility.statusRecord && (
              // The status colour is the department's choice, stored as data,
              // so it cannot be trusted as text on a tint of itself (a pale
              // one fails contrast). It stays as a tint and a dot; the label
              // takes the theme's text colour, as on the dashboard.
              <span
                className="text-theme-text-primary inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium"
                style={{
                  backgroundColor: facility.statusRecord.color ? `${facility.statusRecord.color}20` : undefined,
                }}
              >
                {facility.statusRecord.color && (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: facility.statusRecord.color }}
                    aria-hidden="true"
                  />
                )}
                {facility.statusRecord.name}
              </span>
            )}
            {facility.isArchived && (
              <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-xs text-amber-700 dark:text-amber-400">
                Archived
              </span>
            )}
          </span>
        }
        subtitle={
          (facility.facilityNumber || address) && (
            <span className="flex flex-wrap items-center gap-2 text-sm">
              {facility.facilityNumber && <span>{facility.facilityNumber}</span>}
              {facility.facilityNumber && address && <span>·</span>}
              {address && <span className="min-w-0 wrap-break-word">{address}</span>}
            </span>
          )
        }
        actions={
          (facility.isArchived ? canManage : canDelete) &&
          (facility.isArchived ? (
            <button
              onClick={() => {
                void handleRestore();
              }}
              className="btn-success flex items-center gap-1.5 text-sm"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Restore
            </button>
          ) : (
            <button
              onClick={() => {
                void handleArchive();
              }}
              className="btn-secondary flex items-center gap-1.5 text-sm"
            >
              <Archive className="h-3.5 w-3.5" /> Archive
            </button>
          ))
        }
      />

      {/* Main Layout: Sidebar + Content */}
      <div className="flex flex-col gap-6 sm:flex-row">
        {/* Sidebar Navigation */}
        <nav className="w-full shrink-0 sm:w-56" aria-label="Facility sections">
          <div className="surface-opaque border-theme-surface-border sticky top-6 rounded-lg border p-2 shadow-sm">
            {visibleSections.map((navSection) => {
              const Icon = navSection.icon;
              const isActive = section === navSection.id;
              return (
                <button
                  key={navSection.id}
                  onClick={() => setActiveSection(navSection.id)}
                  aria-current={isActive ? 'true' : undefined}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-red-500/10 text-red-700 dark:text-red-400'
                      : 'text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-hover'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {navSection.label}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Content Area */}
        <div className="min-w-0 flex-1">
          {section === 'overview' && (
            <OverviewSection
              facility={facility}
              facilityTypes={facilityTypes}
              facilityStatuses={facilityStatuses}
              canManage={canEdit}
            />
          )}
          {section === 'rooms' && (
            <RoomsSection facilityId={facility.id} canCreate={canCreate} canEdit={canEdit} canDelete={canDelete} />
          )}
          {section === 'systems' && (
            <SystemsSection facilityId={facility.id} canCreate={canCreate} canEdit={canEdit} canDelete={canDelete} />
          )}
          {section === 'maintenance' && (
            <MaintenanceSection facilityId={facility.id} canEdit={canMaintenance} canDelete={canDelete} />
          )}
          {section === 'inspections' && (
            <InspectionsSection
              facilityId={facility.id}
              canCreate={canCreate}
              canEdit={canEdit}
              canDelete={canDelete}
            />
          )}
          {section === 'utilities' && (
            <UtilitiesSection facilityId={facility.id} canDelete={canDelete} canCreate={canCreate} canEdit={canEdit} />
          )}
          {section === 'contacts' && (
            <ContactsSection facilityId={facility.id} canCreate={canCreate} canEdit={canEdit} canDelete={canDelete} />
          )}
          {section === 'access-keys' && (
            <AccessKeysSection facilityId={facility.id} canDelete={canDelete} canCreate={canEdit} canEdit={canEdit} />
          )}
          {section === 'shutoffs' && (
            <ShutoffsSection facilityId={facility.id} canDelete={canDelete} canCreate={canCreate} canEdit={canEdit} />
          )}
          {section === 'capital-projects' && (
            <CapitalProjectsSection
              facilityId={facility.id}
              canDelete={canDelete}
              canCreate={canCreate}
              canEdit={canEdit}
            />
          )}
          {section === 'insurance' && (
            <InsuranceSection facilityId={facility.id} canDelete={canDelete} canCreate={canCreate} canEdit={canEdit} />
          )}
          {section === 'occupants' && (
            <OccupantsSection facilityId={facility.id} canDelete={canDelete} canCreate={canCreate} canEdit={canEdit} />
          )}
          {section === 'compliance' && (
            <ComplianceSection facilityId={facility.id} canCreate={canCreate} canEdit={canEdit} canDelete={canDelete} />
          )}
          {section === 'files' && (
            <FilesSection
              facilityId={facility.id}
              canCreate={canCreate}
              canEdit={canEdit}
              canDelete={canDelete}
              canViewSensitive={canViewSensitive}
            />
          )}
        </div>
      </div>
    </div>
  );
}
