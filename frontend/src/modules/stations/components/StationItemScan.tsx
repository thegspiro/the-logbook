/**
 * Scan an item from any page of a station that opens Inventory, without
 * choosing a box to scan into first.
 *
 * Opens the item at once from the home screen and from item pages. Anywhere
 * else the member may be part-way through something, so it says what was
 * scanned and leaves going there to them.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Modal } from '../../../components/Modal';
import { useCodeReader } from '../hooks/useCodeReader';
import { isOverlaySurfaceOpen } from '../../../hooks/useOverlaySurface';
import { currentScanTarget } from '../../../hooks/useScanTarget';
import type { InventoryItem, StorageAreaScanHit } from '../../../services/eventServices';
import { inventoryService } from '../../../services/inventoryService';
import { useAuthStore } from '../../../stores/authStore';
import { getErrorMessage } from '../../../utils/errorHandling';
import { sizeLabel } from '../../inventory/types';
import { exactCodeMatch } from '../../inventory/utils/scanMatch';
import { isBadgeCode, isIssuedCardCode } from '../../membership/constants/idCards';
import { STATION_HOME_PATH } from '../stationPages';

/** The server refuses anything longer; a jammed reader can type more. */
const LONGEST_CODE = 255;

const OPENS_AT_ONCE = [/^\/inventory\/items(\/|$)/, /^\/inventory\/admin\/items$/];
const opensAtOnce = (pathname: string) =>
  pathname === STATION_HOME_PATH || OPENS_AT_ONCE.some((page) => page.test(pathname));

type Found = { item: InventoryItem } | { area: StorageAreaScanHit } | { message: string };

const itemPath = (item: InventoryItem) => `/inventory/items/${item.id}`;

export const StationItemScan: React.FC = () => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const canManage = useAuthStore((s) => s.checkPermission)('inventory.manage');
  const [found, setFound] = useState<Found | null>(null);
  // Only the latest scan may answer: a slow one must not replace it.
  const latest = useRef(0);
  // Where the member is when the answer comes, which may not be where they scanned.
  const now = useRef({ pathname, showing: false });
  useEffect(() => {
    now.current = { pathname, showing: found !== null };
  }, [pathname, found]);
  useEffect(
    () => () => {
      latest.current += 1;
    },
    []
  );

  const close = useCallback(() => {
    latest.current += 1;
    setFound(null);
  }, []);

  const lookUp = async (code: string) => {
    const scan = ++latest.current;
    // Dropped too when another dialog opened since: a scan made now would be.
    const wanted = () => scan === latest.current && (now.current.showing || !isOverlaySurfaceOpen());
    const show = (answer: Found) => {
      if (wanted()) setFound(answer);
    };
    if (code.length > LONGEST_CODE) {
      show({ message: 'That code is too long to be an item’s.' });
      return;
    }
    try {
      const { results, storage_areas } = await inventoryService.lookupByCode(code);
      const area = storage_areas?.[0];
      const item = exactCodeMatch(code, results)?.item;
      if (area) {
        show({ area });
      } else if (!item) {
        show({ message: `No item has the code “${code}”.` });
      } else if (opensAtOnce(now.current.pathname)) {
        if (!wanted()) return;
        setFound(null);
        void navigate(itemPath(item));
      } else {
        show({ item });
      }
    } catch (err: unknown) {
      show({ message: getErrorMessage(err, 'The code could not be looked up. Try again.') });
    }
  };

  useCodeReader(true, (code) => {
    const target = found ? null : currentScanTarget();
    // Some other dialog is waiting for an answer. The code is still taken, or
    // the reader's Enter would press whichever of its buttons has focus.
    if (!found && !target && isOverlaySurfaceOpen()) return true;
    // An earlier scan still being looked up has been overtaken.
    latest.current += 1;
    if (isBadgeCode(code) || isIssuedCardCode(code)) {
      // Never looked up, here or by the page: these sign a member in, so they
      // stay out of web addresses.
      setFound({ message: 'That is a member’s ID card, not an item.' });
    } else if (target) {
      target(code);
    } else {
      void lookUp(code);
    }
    return true;
  });

  if (!found) return null;

  const link =
    'item' in found
      ? { to: itemPath(found.item), label: 'Open item' }
      : 'area' in found && canManage
        ? { to: `/inventory/storage-areas?area=${encodeURIComponent(found.area.id)}`, label: 'Open storage area' }
        : null;

  return (
    <Modal
      isOpen
      onClose={close}
      title="Scanned"
      size="sm"
      footer={
        <>
          {link && (
            <Link to={link.to} onClick={close} className="btn-primary w-full text-center sm:w-auto">
              {link.label}
            </Link>
          )}
          <button type="button" onClick={close} className="btn-secondary w-full sm:w-auto">
            Close
          </button>
        </>
      }
    >
      <div role="status" className="space-y-1">
        {'item' in found && (
          <>
            <p className="text-theme-text-primary text-lg font-semibold break-words">{found.item.name}</p>
            <p className="text-theme-text-secondary">
              {[
                found.item.size && `Size ${sizeLabel(found.item.size)}`,
                found.item.color,
                found.item.serial_number && `Serial ${found.item.serial_number}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </>
        )}
        {'area' in found && (
          <p className="text-theme-text-primary">
            That is the label of the storage area <span className="font-semibold">{found.area.name}</span>.
          </p>
        )}
        {'message' in found && <p className="text-theme-text-primary break-words">{found.message}</p>}
      </div>
    </Modal>
  );
};
