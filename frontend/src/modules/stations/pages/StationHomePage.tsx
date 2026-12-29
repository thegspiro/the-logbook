import React from 'react';
import { Link, Navigate } from 'react-router';
import { useEnabledModules } from '../../../hooks/useEnabledModules';
import { useAuthStore } from '../../../stores/authStore';
import { STATION_PAGES } from '../stationPages';

/** The first screen after signing in at a station: large buttons for its areas. */
const StationHomePage: React.FC = () => {
  const user = useAuthStore((s) => s.user);
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const { isModuleOn } = useEnabledModules();
  const station = user?.station;

  // Somebody's own browser: the address means nothing there.
  if (!station) return <Navigate to="/dashboard" replace />;

  const areas = station.areas
    .map((key) => ({ key, ...STATION_PAGES[key] }))
    .filter((area) => area.tiles && (!area.module || isModuleOn(area.module)))
    .map((area) => ({
      ...area,
      tiles: (area.tiles ?? []).filter((tile) => !tile.anyPermission || tile.anyPermission.some(checkPermission)),
    }))
    .filter((area) => area.tiles.length > 0);

  return (
    <div data-page-main className="mx-auto w-full max-w-6xl space-y-8 px-4 py-6">
      <h1 className="text-theme-text-primary text-3xl font-bold">
        Welcome, {user?.preferred_name || user?.first_name || user?.username}
      </h1>
      {areas.length === 0 && (
        <p className="text-theme-text-secondary text-lg">
          Nothing at this station is open to you. Press Done, or ask an officer about your access.
        </p>
      )}
      {areas.map((area) => (
        <section key={area.key} aria-labelledby={`station-area-${area.key}`}>
          <h2 id={`station-area-${area.key}`} className="text-theme-text-primary mb-3 text-xl font-bold">
            {area.label}
          </h2>
          <ul className="card-grid">
            {area.tiles.map(({ path, label, description, icon: Icon }) => (
              <li key={path}>
                <Link
                  to={path}
                  className="card hover:bg-theme-surface-hover flex h-full min-h-24 items-center gap-4 p-5 transition-colors"
                >
                  <Icon className="text-theme-text-primary h-9 w-9 shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="text-theme-text-primary block text-lg font-semibold">{label}</span>
                    <span className="text-theme-text-secondary block">{description}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
};

export default StationHomePage;
