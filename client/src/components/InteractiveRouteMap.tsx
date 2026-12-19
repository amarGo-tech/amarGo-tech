import { type CSSProperties, type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

export type RouteMapPoint = {
  lat: number;
  lng: number;
};

export type RouteMapMarker = {
  id: string;
  point: RouteMapPoint;
  label: string;
  kind: "store" | "courier" | "customer" | "offer" | "gps";
  accuracyMeters?: number;
};

export type RouteMapLine = {
  id: string;
  from: RouteMapPoint;
  to: RouteMapPoint;
  kind?: "pickup" | "dropoff" | "neutral";
};

const tileSize = 256;
const minZoom = 10;
const maxZoom = 18;
const maxLatitude = 85.0511287798066;

function clampZoom(zoom: number) {
  return Number.isFinite(zoom) ? Math.min(maxZoom, Math.max(minZoom, Math.round(zoom))) : 14;
}

function longitudeToTileX(lng: number, zoomLevel: number) {
  return ((lng + 180) / 360) * 2 ** zoomLevel;
}

function latitudeToTileY(lat: number, zoomLevel: number) {
  const latitudeRadians = (Math.max(-maxLatitude, Math.min(maxLatitude, lat)) * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(latitudeRadians) + 1 / Math.cos(latitudeRadians)) / Math.PI) / 2) * 2 ** zoomLevel;
}

function tileXToLongitude(x: number, zoomLevel: number) {
  return (x / 2 ** zoomLevel) * 360 - 180;
}

function tileYToLatitude(y: number, zoomLevel: number) {
  const radians = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** zoomLevel)));
  return (radians * 180) / Math.PI;
}

function mapTileUrl(x: number, y: number, zoomLevel: number) {
  const count = 2 ** zoomLevel;
  return `https://tile.openstreetmap.org/${zoomLevel}/${((x % count) + count) % count}/${y}.png`;
}


function isValidPoint(point: RouteMapPoint | null | undefined): point is RouteMapPoint {
  if (!point) return false;
  return typeof point.lat === "number" && typeof point.lng === "number"
    && Number.isFinite(point.lat) && Number.isFinite(point.lng)
    && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180;
}

function centerFor(points: RouteMapPoint[]) {
  const usable = points.filter(isValidPoint);
  if (!usable.length) return { lat: 47.91785, lng: 106.93528 };
  return {
    lat: usable.reduce((sum, point) => sum + Number(point.lat), 0) / usable.length,
    lng: usable.reduce((sum, point) => sum + Number(point.lng), 0) / usable.length,
  };
}

function projectPoint(point: RouteMapPoint, center: RouteMapPoint, zoomLevel: number) {
  return {
    x: (longitudeToTileX(Number(point.lng), zoomLevel) - longitudeToTileX(Number(center.lng), zoomLevel)) * tileSize,
    y: (latitudeToTileY(Number(point.lat), zoomLevel) - latitudeToTileY(Number(center.lat), zoomLevel)) * tileSize,
  };
}

function pointStyle(point: RouteMapPoint, center: RouteMapPoint, zoomLevel: number): CSSProperties {
  const projected = projectPoint(point, center, zoomLevel);
  return {
    "--map-x": `calc(50% + ${projected.x}px)`,
    "--map-y": `calc(50% + ${projected.y}px)`,
  } as CSSProperties;
}

function lineStyle(line: RouteMapLine, center: RouteMapPoint, zoomLevel: number): CSSProperties {
  const from = projectPoint(line.from, center, zoomLevel);
  const to = projectPoint(line.to, center, zoomLevel);
  const dx = to.x - from.x;
  const dy = to.y - from.y;

  return {
    "--route-left": `calc(50% + ${from.x}px)`,
    "--route-top": `calc(50% + ${from.y}px)`,
    "--route-width": `${Math.sqrt(dx ** 2 + dy ** 2)}px`,
    "--route-angle": `${Math.atan2(dy, dx)}rad`,
  } as CSSProperties;
}

export function InteractiveRouteMap({
  className = "",
  markers,
  routes = [],
  initialZoom = 14,
  statusLabel,
  statusDetail,
  children,
  onSelectPoint,
}: {
  className?: string;
  markers: RouteMapMarker[];
  routes?: RouteMapLine[];
  initialZoom?: number;
  statusLabel?: string;
  statusDetail?: string;
  children?: ReactNode;
  onSelectPoint?: (point: RouteMapPoint) => void;
}) {
  const safeMarkers = useMemo(() => markers.filter((marker) => isValidPoint(marker.point)), [markers]);
  const safeRoutes = useMemo(() => routes.filter((route) => isValidPoint(route.from) && isValidPoint(route.to)), [routes]);
  const pointsKey = safeMarkers.map((marker) => `${marker.id}:${Number(marker.point.lat).toFixed(6)},${Number(marker.point.lng).toFixed(6)}`).join("|");
  const initialCenter = useMemo(() => centerFor(safeMarkers.map((marker) => marker.point)), [pointsKey]);
  const [center, setCenter] = useState(initialCenter);
  const [zoom, setZoom] = useState(() => clampZoom(initialZoom));
  const dragRef = useRef<{ pointerId: number; x: number; y: number; center: RouteMapPoint } | null>(null);

  useEffect(() => {
    setCenter(initialCenter);
  }, [initialCenter]);

  const tiles = useMemo(() => {
    const centerX = longitudeToTileX(center.lng, zoom);
    const centerY = latitudeToTileY(center.lat, zoom);
    const baseX = Math.floor(centerX);
    const baseY = Math.floor(centerY);
    const offsets = [-2, -1, 0, 1, 2];

    return offsets.flatMap((offsetY) => offsets.map((offsetX) => {
      const x = baseX + offsetX;
      const y = baseY + offsetY;
      return {
        key: `${zoom}-${x}-${y}`,
        x,
        y,
        style: {
          left: `calc(50% + ${(x - centerX) * tileSize}px)`,
          top: `calc(50% + ${(y - centerY) * tileSize}px)`,
        } as CSSProperties,
      };
    })).filter((tile) => tile.y >= 0 && tile.y < 2 ** zoom);
  }, [center, zoom]);

  function zoomBy(delta: number) {
    setZoom((current) => Math.min(maxZoom, Math.max(minZoom, current + delta)));
  }

  function onWheel(event: React.WheelEvent<HTMLDivElement>) {
    event.preventDefault();
    zoomBy(event.deltaY > 0 ? -1 : 1);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || dragRef.current) return;
    if ((event.target as HTMLElement).closest("button, a, input, textarea, select")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, center };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const centerX = longitudeToTileX(drag.center.lng, zoom) - (event.clientX - drag.x) / tileSize;
    const centerY = latitudeToTileY(drag.center.lat, zoom) - (event.clientY - drag.y) / tileSize;
    const longitude = tileXToLongitude(centerX, zoom);
    setCenter({
      lat: tileYToLatitude(Math.max(0, Math.min(2 ** zoom, centerY)), zoom),
      lng: ((longitude + 180) % 360 + 360) % 360 - 180,
    });
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    dragRef.current = null;
  }

  return (
    <div
      className={`interactive-route-map ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onLostPointerCapture={() => { dragRef.current = null; }}
      onWheel={onWheel}
    >
      <div className="interactive-route-map-tiles" aria-hidden="true">
        {tiles.map((tile) => (
          <img alt="" draggable={false} key={tile.key} src={mapTileUrl(tile.x, tile.y, zoom)} style={tile.style} />
        ))}
      </div>
      {safeRoutes.map((route) => (
        <span className={`interactive-route-line route-${route.kind ?? "neutral"}`} key={route.id} style={lineStyle(route, center, zoom)} />
      ))}
      {safeMarkers.filter((marker) => Number(marker.accuracyMeters) > 0).map((marker) => {
        const metersPerPixel = 156543.03392 * Math.cos(Number(marker.point.lat) * Math.PI / 180) / 2 ** zoom;
        const diameter = 2 * Number(marker.accuracyMeters) / metersPerPixel;
        return <span key={`accuracy-${marker.id}`} className="gps-accuracy-circle" style={{
          ...pointStyle(marker.point, center, zoom), width: diameter, height: diameter,
        }} aria-hidden="true" />;
      })}
      {safeMarkers.map((marker) => (
        <span
          aria-label={marker.label}
          className={`interactive-route-marker marker-${marker.kind}`}
          key={marker.id}
          style={pointStyle(marker.point, center, zoom)}
          title={marker.label}
        >
          {marker.kind === "courier" ? "" : marker.kind === "customer" ? "" : ""}
        </span>
      ))}
      <div className="interactive-route-controls">
        <button onClick={() => zoomBy(1)} type="button" aria-label="Ойртуулах">+</button>
        <button onClick={() => zoomBy(-1)} type="button" aria-label="Холдуулах">-</button>
      </div>
      {onSelectPoint && (
        <>
          <span className="delivery-map-crosshair" aria-hidden="true">⊕</span>
          <button className="delivery-map-confirm" type="button" onClick={() => onSelectPoint(center)}>
            Энэ цэгт хүргэх
          </button>
        </>
      )}
      {(statusLabel || statusDetail) && (
        <div className="interactive-route-status">
          {statusLabel && <strong>{statusLabel}</strong>}
          {statusDetail && <span>{statusDetail}</span>}
        </div>
      )}
      {children}
    </div>
  );

  
}


