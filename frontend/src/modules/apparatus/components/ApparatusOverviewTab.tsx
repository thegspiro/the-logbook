/**
 * Apparatus Overview Tab Component
 *
 * Displays the overview tab with Vehicle Details, Specifications,
 * Financial Info, Quick Stats, Expiration Dates, NFPA Compliance, and Notes cards.
 */

import React from 'react';
import { Truck, Gauge, DollarSign, Clock, Calendar, Shield } from 'lucide-react';
import { ApparatusTypeBadge } from './ApparatusTypeBadge';
import { FUEL_TYPE_LABELS, type Apparatus, type ApparatusType } from '../types';
import { formatCurrency } from '@/utils/currencyFormatting';
import { formatDate, formatNumber } from '../../../utils/dateFormatting';

interface ApparatusOverviewTabProps {
  currentApparatus: Apparatus;
  apparatusType: ApparatusType | undefined;
  timezone: string;
  /** Whether the department tracks NFPA apparatus compliance. */
  nfpaEnabled: boolean;
  onOpenNfpa?: (() => void) | undefined;
}

export const ApparatusOverviewTab: React.FC<ApparatusOverviewTabProps> = ({
  currentApparatus,
  apparatusType,
  timezone,
  nfpaEnabled,
  onOpenNfpa,
}) => {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      {/* Main Info Card */}
      <div className="space-y-6 lg:col-span-2">
        {/* Vehicle Details */}
        <div className="card p-6">
          <h2 className="text-theme-text-primary mb-4 flex items-center gap-2 font-bold">
            <Truck className="h-5 w-5" />
            Vehicle Details
          </h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Type</p>
              {apparatusType && <ApparatusTypeBadge type={apparatusType} />}
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Year</p>
              <p className="text-theme-text-primary">{currentApparatus.year || '-'}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Make</p>
              <p className="text-theme-text-primary">{currentApparatus.make || '-'}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Model</p>
              <p className="text-theme-text-primary">{currentApparatus.model || '-'}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Body Manufacturer</p>
              <p className="text-theme-text-primary">{currentApparatus.bodyManufacturer || '-'}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">VIN</p>
              <p className="text-theme-text-primary font-mono text-sm">{currentApparatus.vin || '-'}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">License Plate</p>
              <p className="text-theme-text-primary">{currentApparatus.licensePlate || '-'}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Radio ID</p>
              <p className="text-theme-text-primary">{currentApparatus.radioId || '-'}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Asset Tag</p>
              <p className="text-theme-text-primary break-all">{currentApparatus.assetTag || '-'}</p>
            </div>
          </div>
        </div>

        {/* Specifications */}
        <div className="card p-6">
          <h2 className="text-theme-text-primary mb-4 flex items-center gap-2 font-bold">
            <Gauge className="h-5 w-5" />
            Specifications
          </h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Minimum Staffing</p>
              <p className="text-theme-text-primary">{currentApparatus.minStaffing} crew</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Fuel Type</p>
              <p className="text-theme-text-primary">
                {currentApparatus.fuelType ? FUEL_TYPE_LABELS[currentApparatus.fuelType] : '-'}
              </p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Fuel Capacity</p>
              <p className="text-theme-text-primary">
                {currentApparatus.fuelCapacityGallons != null ? `${currentApparatus.fuelCapacityGallons} gal` : '-'}
              </p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Seating Capacity</p>
              <p className="text-theme-text-primary">{currentApparatus.seatingCapacity || '-'}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">GVWR</p>
              <p className="text-theme-text-primary">
                {currentApparatus.gvwr != null ? `${formatNumber(currentApparatus.gvwr)} lbs` : '-'}
              </p>
            </div>
            {currentApparatus.pumpCapacityGpm != null && (
              <div>
                <p className="text-theme-text-muted text-xs uppercase">Pump Capacity</p>
                <p className="text-theme-text-primary">{currentApparatus.pumpCapacityGpm} GPM</p>
              </div>
            )}
            {currentApparatus.tankCapacityGallons != null && (
              <div>
                <p className="text-theme-text-muted text-xs uppercase">Tank Capacity</p>
                <p className="text-theme-text-primary">{currentApparatus.tankCapacityGallons} gal</p>
              </div>
            )}
            {currentApparatus.foamCapacityGallons != null && (
              <div>
                <p className="text-theme-text-muted text-xs uppercase">Foam Capacity</p>
                <p className="text-theme-text-primary">{currentApparatus.foamCapacityGallons} gal</p>
              </div>
            )}
            {currentApparatus.ladderLengthFeet != null && (
              <div>
                <p className="text-theme-text-muted text-xs uppercase">Ladder Length</p>
                <p className="text-theme-text-primary">{currentApparatus.ladderLengthFeet} ft</p>
              </div>
            )}
          </div>
        </div>

        {/* Financial Info */}
        <div className="card p-6">
          <h2 className="text-theme-text-primary mb-4 flex items-center gap-2 font-bold">
            <DollarSign className="h-5 w-5" />
            Financial Information
          </h2>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Purchase Date</p>
              <p className="text-theme-text-primary">{formatDate(currentApparatus.purchaseDate, timezone)}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Purchase Price</p>
              <p className="text-theme-text-primary">{formatCurrency(currentApparatus.purchasePrice)}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">Current Value</p>
              <p className="text-theme-text-primary">{formatCurrency(currentApparatus.currentValue)}</p>
            </div>
            <div>
              <p className="text-theme-text-muted text-xs uppercase">In Service Date</p>
              <p className="text-theme-text-primary">{formatDate(currentApparatus.inServiceDate, timezone)}</p>
            </div>
            {currentApparatus.isFinanced && (
              <>
                <div>
                  <p className="text-theme-text-muted text-xs uppercase">Financing Company</p>
                  <p className="text-theme-text-primary">{currentApparatus.financingCompany || '-'}</p>
                </div>
                <div>
                  <p className="text-theme-text-muted text-xs uppercase">Monthly Payment</p>
                  <p className="text-theme-text-primary">{formatCurrency(currentApparatus.monthlyPayment)}</p>
                </div>
                <div>
                  <p className="text-theme-text-muted text-xs uppercase">Financing Ends</p>
                  <p className="text-theme-text-primary">{formatDate(currentApparatus.financingEndDate, timezone)}</p>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Sidebar */}
      <div className="space-y-6">
        {/* Quick Stats */}
        <div className="card p-6">
          <h2 className="text-theme-text-primary mb-4 font-bold">Quick Stats</h2>
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-theme-text-muted flex items-center gap-2">
                <Gauge className="h-4 w-4" />
                <span>Mileage</span>
              </div>
              <span className="text-theme-text-primary font-semibold">
                {currentApparatus.currentMileage != null ? formatNumber(currentApparatus.currentMileage) : '-'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <div className="text-theme-text-muted flex items-center gap-2">
                <Clock className="h-4 w-4" />
                <span>Hours</span>
              </div>
              <span className="text-theme-text-primary font-semibold">
                {currentApparatus.currentHours != null ? formatNumber(currentApparatus.currentHours) : '-'}
              </span>
            </div>
          </div>
        </div>

        {/* Important Dates */}
        <div className="card p-6">
          <h2 className="text-theme-text-primary mb-4 flex items-center gap-2 font-bold">
            <Calendar className="h-5 w-5" />
            Expiration Dates
          </h2>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-theme-text-muted text-sm">Registration</span>
              <span className="text-theme-text-primary text-sm">
                {formatDate(currentApparatus.registrationExpiration, timezone)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-theme-text-muted text-sm">Inspection</span>
              <span className="text-theme-text-primary text-sm">
                {formatDate(currentApparatus.inspectionExpiration, timezone)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-theme-text-muted text-sm">Insurance</span>
              <span className="text-theme-text-primary text-sm">
                {formatDate(currentApparatus.insuranceExpiration, timezone)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-theme-text-muted text-sm">Warranty</span>
              <span className="text-theme-text-primary text-sm">
                {formatDate(currentApparatus.warrantyExpiration, timezone)}
              </span>
            </div>
          </div>
        </div>

        {/* NFPA Compliance */}
        {nfpaEnabled && currentApparatus.nfpaTrackingEnabled && (
          <div className="card p-6">
            <h2 className="text-theme-text-primary mb-4 flex items-center gap-2 font-bold">
              <Shield className="h-5 w-5" />
              NFPA Compliance
            </h2>
            <p className="text-theme-text-secondary mb-3 text-sm">
              Required tests and compliance items are tracked for this apparatus.
            </p>
            {onOpenNfpa && (
              <button type="button" onClick={onOpenNfpa} className="btn-secondary text-sm">
                Open NFPA compliance
              </button>
            )}
          </div>
        )}

        {/* Notes */}
        {currentApparatus.notes && (
          <div className="card p-6">
            <h2 className="text-theme-text-primary mb-4 font-bold">Notes</h2>
            <p className="text-theme-text-secondary text-sm whitespace-pre-wrap">{currentApparatus.notes}</p>
          </div>
        )}
      </div>
    </div>
  );
};

export default ApparatusOverviewTab;
