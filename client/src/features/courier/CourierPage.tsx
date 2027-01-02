import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from "react";
import { BrandLogo } from "../../components/BrandLogo";
import { InteractiveRouteMap, type RouteMapLine, type RouteMapMarker } from "../../components/InteractiveRouteMap";
import { NotificationBell } from "../../components/NotificationBell";
import { StateBlock } from "../../components/StateBlock";
import { postJson } from "../../shared/api";
import { formatOrderDateTime, statusColorOf, translateStatus } from "../../shared/orderStatus";
import { useRealtimeResource } from "../../shared/useRealtimeResource";
import type { QueueItem } from "../../shared/types";

type CourierDashboard = {
  online: boolean;
  employeeName: string;
  profile?: EmployeeProfile;
  verificationLogs?: Array<{
    id: string;
    provider: string;
    status: string;
    type: "face" | "identity";
    createdAt: string;
    verifiedAt?: string | null;
  }>;
  vehicleType?: string;
  vehicleLabel: string;
  jobs: QueueItem[];
  completedDeliveriesCount?: number;
  closedDeliveriesCount?: number;
  recentDeliveries?: Array<{ deliveredAt: string; payoutMnt: string }>;
  ratings?: {
    average: number;
    count: number;
    latest: Array<{ id: string; createdAt: string; storeName: string; score: number; comment: string }>;
  };
  verificationText: string;
  verificationStatus: string;
};

type RankTier = {
  title: string;
  max: number;
  bonusMnt: number;
};

const rankTiers: RankTier[] = [
  { title: "Дөнгөж эхэлсэн", max: 30, bonusMnt: 15000 },
  { title: "Идэвхтэй ажилтан", max: 70, bonusMnt: 35000 },
  { title: "Туршлагатай ажилтан", max: 150, bonusMnt: 75000 },
  { title: "Алтан ажилтан", max: Infinity, bonusMnt: 150000 },
];

const claimedTiersStorageKey = "deliverhub-courier-claimed-tiers";

type EmployeeProfile = {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  age: string | number;
  gender: string;
  homeAddress: string;
  emergencyPhones: string;
  avatarDataUrl?: string;
  vehicleType?: string;
  vehiclePlate?: string;
};

type CourierTab = "home" | "deliveries" | "wallet" | "profile";

type GeoPoint = {
  lat: number;
  lng: number;
};

type MapPoint = {
  x: number;
  y: number;
};

const fallbackPosition: GeoPoint = { lat: 47.91785, lng: 106.93528 };
const tileSize = 256;
const mapViewportCenterY = 195;
const courierOfferTimeoutMs = 10_000;
const activePickupStates = ["ACCEPTED", "ARRIVING_PICKUP", "PICKUP_VERIFICATION"];
const serverConfirmedRouteStates = ["ARRIVING_PICKUP", "PICKUP_VERIFICATION"];
const employeeUiDeployMarker = "employee-work-mode-offer-card-v11";
const employeeProfileImageMaxBytes = 600_000;
const vehicleOptions = [
  { value: "WALK", label: "Явган" },
  { value: "MOPED", label: "Мопед" },
  { value: "CAR", label: "Машин" },
];

function isAuthSessionError(message?: string | null) {
  const normalized = String(message ?? "").toLowerCase();
  return normalized.includes("token")
    || normalized.includes("expired")
    || normalized.includes("unauthenticated")
    || normalized.includes("нэвтрэх")
    || normalized.includes("хугацаа");
}

const text = {
  title: "\u0425\u04AF\u0440\u0433\u044D\u043B\u0442\u0438\u0439\u043D \u0430\u0436\u0438\u043B\u0442\u0430\u043D",
  startWork: "\u0410\u0436\u0438\u043B \u044D\u0445\u043B\u04AF\u04AF\u043B\u044D\u0445",
  stopWork: "\u0410\u0436\u043B\u0430\u0430\u0441 \u0431\u0443\u0443\u0445",
  working: "\u0410\u0436\u0438\u043B\u043B\u0430\u0436 \u0431\u0430\u0439\u043D\u0430",
  offWork: "\u0410\u0436\u043B\u0430\u0430\u0441 \u0431\u0443\u0443\u0441\u0430\u043D",
  confirmStart: "\u0410\u0436\u0438\u043B \u044D\u0445\u043B\u04AF\u04AF\u043B\u044D\u0445 \u04AF\u04AF?",
  confirmStop: "\u0410\u0436\u043B\u0430\u0430\u0441 \u0431\u0443\u0443\u0445 \u04AF\u04AF?",
  map: "\u041E\u0439\u0440\u043E\u043B\u0446\u043E\u043E\u0445 pickup \u0445\u04AF\u0441\u044D\u043B\u0442\u04AF\u04AF\u0434",
  accept: "\u0410\u0436\u0438\u043B \u0430\u0432\u0430\u0445",
  reject: "\u0410\u043B\u0433\u0430\u0441\u0430\u0445",
  vehicle: "\u0422\u04E9\u0440\u04E9\u043B",
  weight: "\u0416\u0438\u043D",
  payout: "\u0425\u04E9\u043B\u0441",
  distance: "\u0437\u0430\u0439\u0442\u0430\u0439",
  otp: "QR + OTP \u0448\u0430\u0430\u0440\u0434\u043B\u0430\u0433\u0430\u0442\u0430\u0439",
  verified: "\u0411\u0430\u0442\u0430\u043B\u0433\u0430\u0430\u0436\u0441\u0430\u043D",
  identity: "\u0411\u0430\u0442\u0430\u043B\u0433\u0430\u0430\u0436\u0443\u0443\u043B\u0430\u043B\u0442\u044B\u043D \u0442\u04E9\u043B\u04E9\u0432",
  noJobs: "\u041E\u0434\u043E\u043E\u0445\u043E\u043D\u0434\u043E\u043E \u043E\u0439\u0440\u043E\u043B\u0446\u043E\u043E \u0445\u04AF\u0441\u044D\u043B\u0442 \u0430\u043B\u0433\u0430.",
  actionError: "\u04AE\u0439\u043B\u0434\u044D\u043B \u0430\u043C\u0436\u0441\u0430\u043D\u0433\u04AF\u0439.",
  menu: "\u0426\u044D\u0441",
  deliveriesTab: "\u0425\u04AF\u0440\u0433\u044D\u043B\u0442",
  walletTab: "Хэтэвч",
  profileTab: "\u041F\u0440\u043E\u0444\u0430\u0439\u043B",
  pickup: "\u0410\u0432\u0430\u0445 \u0433\u0430\u0437\u0430\u0440",
  dropoff: "\u0425\u04AF\u0440\u0433\u044D\u0445 \u0433\u0430\u0437\u0430\u0440",
  incoming: "\u0428\u0438\u043D\u044D \u0445\u04AF\u0440\u0433\u044D\u043B\u0442\u0438\u0439\u043D \u0445\u04AF\u0441\u044D\u043B\u0442",
  myOrders: "\u041C\u0438\u043D\u0438\u0439 \u0437\u0430\u0445\u0438\u0430\u043B\u0433\u0443\u0443\u0434",
  searchOrders: "\u0417\u0430\u0445\u0438\u0430\u043B\u0433\u044B\u043D \u0434\u0443\u0433\u0430\u0430\u0440, \u043D\u044D\u0440, \u0445\u0430\u044F\u0433\u0430\u0430\u0440 \u0445\u0430\u0439\u0445...",
  allOrders: "\u0411\u04AF\u0433\u0434",
  newOrders: "\u0428\u0438\u043D\u044D",
  deliveringOrders: "\u0425\u04AF\u0440\u0433\u044D\u0433\u0434\u044D\u0436 \u0431\u0443\u0439",
  deliveredOrders: "\u0425\u04AF\u0440\u0433\u044D\u0433\u0434\u0441\u044D\u043D",
  urgent: "\u042F\u0430\u0440\u0430\u043B\u0442\u0430\u0439",
  newRequest: "\u0428\u0438\u043D\u044D \u0445\u04AF\u0440\u0433\u044D\u043B\u0442\u0438\u0439\u043D \u0445\u04AF\u0441\u044D\u043B\u0442",
  approximate: "\u041E\u0439\u0440\u043E\u043B\u0446\u043E\u043E\u0433\u043E\u043E\u0440",
  acceptOrder: "\u0425\u04AF\u043B\u044D\u044D\u043D \u0430\u0432\u0430\u0445",
  details: "\u0414\u044D\u043B\u0433\u044D\u0440\u044D\u043D\u0433\u04AF\u0439",
  locationDenied: "\u0411\u0430\u0439\u0440\u0448\u0438\u043B \u0430\u0432\u0430\u0445 \u044D\u0440\u0445 \u043D\u044D\u044D\u0433\u0434\u044D\u044D\u0433\u04AF\u0439",
  locating: "\u0411\u0430\u0439\u0440\u0448\u0438\u043B \u0442\u043E\u0433\u0442\u043E\u043E\u0436 \u0431\u0430\u0439\u043D\u0430",
  eta: "~12 \u043C\u0438\u043D",
  arrivedStore: "\u0425\u04AF\u0440\u0433\u044D\u043B\u0442 \u0430\u0432\u0430\u0445\u0430\u0434 \u0431\u044D\u043B\u044D\u043D",
  storeOtp: "Дэлгүүрийн хэлсэн 6 оронтой код",
  resendStoreOtp: "Код дахин илгээх",
  arrivedDropoff: "Хэрэглэгч дээр ирлээ",
  customerPhone: "Хэрэглэгчийн утас:",
  callCustomer: "Залгах",
  customerOtp: "Хэрэглэгчийн өгсөн баталгаажуулах код",
  verifyPickup: "\u0410\u0447\u0430\u0430 \u0430\u0432\u0430\u0445",
  verifyDropoff: "\u0425\u04AF\u0440\u0433\u044D\u043B\u0442 \u0434\u0443\u0443\u0441\u0433\u0430\u0445",
  delivered: "\u0425\u04AF\u0440\u0433\u044D\u043B\u0442 \u0430\u043C\u0436\u0438\u043B\u0442\u0442\u0430\u0439",
  settings: "\u0422\u043E\u0445\u0438\u0440\u0433\u043E\u043E",
  bonus: "\u0423\u0440\u0430\u043C\u0448\u0443\u0443\u043B\u0430\u043B",
  home: "\u041D\u04AF\u04AF\u0440",
  history: "\u0422\u04AF\u04AF\u0445",
  control: "\u0425\u044F\u043D\u0430\u043B\u0442",
  profile: "\u041F\u0440\u043E\u0444\u0430\u0439\u043B",
  editProfile: "Профайл засах",
  saveProfile: "Хадгалах",
  cancel: "Болих",
  profileSaved: "Профайл хадгалагдлаа.",
  choosePhoto: "Зураг сонгох",
  firstName: "Нэр",
  lastName: "Овог",
  phoneNumber: "Утас",
  email: "Gmail",
  age: "Нас",
  gender: "Хүйс",
  homeAddress: "Гэрийн хаяг",
  emergencyPhones: "Яаралтай холбогдох",
  vehiclePlate: "Улсын дугаар",
  logout: "\u0413\u0430\u0440\u0430\u0445",
};

function longitudeToTileX(lng: number, zoomLevel: number) {
  return ((lng + 180) / 360) * 2 ** zoomLevel;
}

function latitudeToTileY(lat: number, zoomLevel: number) {
  const latitudeRadians = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(latitudeRadians) + 1 / Math.cos(latitudeRadians)) / Math.PI) / 2) * 2 ** zoomLevel;
}

function getTileUrl(x: number, y: number, zoomLevel: number) {
  return `https://tile.openstreetmap.org/${zoomLevel}/${x}/${y}.png`;
}

function getVisibleTiles(center: GeoPoint, zoomLevel: number) {
  const centerX = longitudeToTileX(center.lng, zoomLevel);
  const centerY = latitudeToTileY(center.lat, zoomLevel);
  const baseX = Math.floor(centerX);
  const baseY = Math.floor(centerY);

  return [-1, 0, 1].flatMap((offsetY) =>
    [-1, 0, 1].map((offsetX) => {
      const x = baseX + offsetX;
      const y = baseY + offsetY;

      return {
        key: `${zoomLevel}-${x}-${y}`,
        urlX: x,
        urlY: y,
        style: {
          left: `${384 + (x - centerX) * tileSize}px`,
          top: `${195 + (y - centerY) * tileSize}px`,
        } as CSSProperties,
      };
    }),
  );
}

function haversineKm(from: GeoPoint, to: GeoPoint) {
  const earthKm = 6371;
  const dLat = ((to.lat - from.lat) * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return earthKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function midpoint(points: GeoPoint[]) {
  if (!points.length) return fallbackPosition;

  return {
    lat: points.reduce((sum, point) => sum + point.lat, 0) / points.length,
    lng: points.reduce((sum, point) => sum + point.lng, 0) / points.length,
  };
}

function createMapProjector(center: GeoPoint, zoomLevel: number) {
  const centerX = longitudeToTileX(center.lng, zoomLevel);
  const centerY = latitudeToTileY(center.lat, zoomLevel);

  return (point: GeoPoint): MapPoint => ({
    x: (longitudeToTileX(point.lng, zoomLevel) - centerX) * tileSize,
    y: (latitudeToTileY(point.lat, zoomLevel) - centerY) * tileSize,
  });
}

function pinStyle(point: MapPoint): CSSProperties {
  return {
    "--pin-x": `calc(50% + ${point.x}px)`,
    "--pin-y": `${mapViewportCenterY + point.y}px`,
  } as CSSProperties;
}

function lineStyle(from: MapPoint, to: MapPoint) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;

  return {
    "--route-left": `calc(50% + ${from.x}px)`,
    "--route-top": `${mapViewportCenterY + from.y}px`,
    "--route-width": `${Math.sqrt(dx ** 2 + dy ** 2)}px`,
    "--route-angle": `${Math.atan2(dy, dx)}rad`,
  } as CSSProperties;
}

function walkingRouteSegments(from: MapPoint, to: MapPoint) {
  const midX = from.x + (to.x - from.x) * 0.52;
  const midY = from.y + (to.y - from.y) * 0.48;
  const turnA = { x: midX, y: from.y + (midY - from.y) * 0.35 };
  const turnB = { x: midX, y: midY };
  const turnC = { x: to.x - (to.x - midX) * 0.2, y: midY };
  const points = [from, turnA, turnB, turnC, to];

  return points.slice(1).map((point, index) => ({
    key: `${index}-${point.x.toFixed(2)}-${point.y.toFixed(2)}`,
    style: lineStyle(points[index], point),
  }));
}

function offerRemainingSeconds(job: QueueItem, now: number) {
  if (job.state !== "OFFERED") return null;
  const createdAtMs = job.createdAt ? new Date(job.createdAt).getTime() : NaN;

  if (Number.isFinite(createdAtMs)) {
    return Math.max(0, Math.ceil((createdAtMs + courierOfferTimeoutMs - now) / 1000));
  }

  return typeof job.offerExpiresInSec === "number" ? Math.max(0, job.offerExpiresInSec) : 12;
}

function profileFromDashboard(data?: CourierDashboard | null): EmployeeProfile {
  const [lastName = "", firstName = ""] = (data?.employeeName ?? "").split(" ");
  return {
    firstName: String(data?.profile?.firstName ?? firstName),
    lastName: String(data?.profile?.lastName ?? lastName),
    phone: String(data?.profile?.phone ?? ""),
    email: String(data?.profile?.email ?? ""),
    age: String(data?.profile?.age ?? ""),
    gender: String(data?.profile?.gender ?? ""),
    homeAddress: String(data?.profile?.homeAddress ?? ""),
    emergencyPhones: String(data?.profile?.emergencyPhones ?? ""),
    avatarDataUrl: data?.profile?.avatarDataUrl ?? "",
    vehicleType: data?.profile?.vehicleType ?? data?.vehicleType ?? "MOPED",
    vehiclePlate: data?.profile?.vehiclePlate ?? "",
  };
}

const closedJobStates = ["CANCELLED", "REJECTED", "FAILED"];

export function CourierPage({ onLogout }: { onLogout?: () => void }) {
  const dashboard = useRealtimeResource<CourierDashboard>("/dashboard", ["courier.dashboard.refresh", "courier.job.updated"]);
  const refreshDashboard = dashboard.refetch;
  const [activeTab, setActiveTab] = useState<CourierTab>("home");
  const [localOnline, setLocalOnline] = useState<boolean | null>(null);
  const [jobs, setJobs] = useState<QueueItem[] | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const previousJobStatesRef = useRef<Record<string, string>>({});
  const [claimedTiers, setClaimedTiers] = useState<number[]>(() => {
    try {
      const raw = localStorage.getItem(claimedTiersStorageKey);
      return raw ? (JSON.parse(raw) as number[]) : [];
    } catch {
      return [];
    }
  });
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileEditing, setProfileEditing] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileForm, setProfileForm] = useState<EmployeeProfile>(() => profileFromDashboard(null));
  const [orderSearch, setOrderSearch] = useState("");
  const [orderFilter, setOrderFilter] = useState<"active" | "completed">("active");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [position, setPosition] = useState<GeoPoint | null>(null);
  const lastLocationPostRef = useRef<{ point: GeoPoint; sentAt: number } | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [otpByJob, setOtpByJob] = useState<Record<string, string>>({});
  const [acceptedRouteJobIds, setAcceptedRouteJobIds] = useState<Set<string>>(() => new Set());
  const profilePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [zoom, setZoom] = useState(13);
  const [offerClock, setOfferClock] = useState(Date.now());
  const isOnline = localOnline ?? dashboard.data?.online ?? false;
  const isVerified = dashboard.data?.verificationStatus === "ACTIVE";
  const allJobs = jobs ?? dashboard.data?.jobs ?? [];
  const visibleJobs = allJobs.filter((job) => {
    if (closedJobStates.includes(job.state)) return false;
    const remaining = offerRemainingSeconds(job, offerClock);
    return remaining == null || remaining > 0;
  });
  const closedCount = dashboard.data?.closedDeliveriesCount
    ?? allJobs.filter((job) => closedJobStates.includes(job.state)).length;
  const workVisibleJobs = isOnline ? visibleJobs : [];
  const newJobs = workVisibleJobs.filter((job) => job.state === "OFFERED");
  const deliveringJobs = workVisibleJobs.filter((job) => !["OFFERED", "DELIVERED"].includes(job.state));
  const deliveredJobs = visibleJobs.filter((job) => job.state === "DELIVERED");
  // One delivery at a time: nothing new is offered until the current one is finished.
  const activeJobs = deliveringJobs.length ? deliveringJobs : newJobs.slice(0, 1);
  const offerJob = deliveringJobs.length ? null : newJobs[0] ?? null;
  const normalizedSearch = orderSearch.trim().toLowerCase();
  const filteredJobs = (orderFilter === "active" ? activeJobs : deliveredJobs).filter((job) => (
    !normalizedSearch || `${job.id} ${job.name} ${job.distance} ${job.dropoffAddress ?? ""}`.toLowerCase().includes(normalizedSearch)
  ));
  const activeMapJob = deliveringJobs[0] ?? null;
  const routeMapJob = activeMapJob
    && (
      acceptedRouteJobIds.has(activeMapJob.id)
      || serverConfirmedRouteStates.includes(activeMapJob.state)
    )
    ? activeMapJob
    : null;
  const pickupPoint = routeMapJob?.routePlan?.pickup ?? offerJob?.routePlan?.pickup;
  const dropoffPoint = routeMapJob?.routePlan?.dropoff ?? offerJob?.routePlan?.dropoff;
  const mapPoints = [position, pickupPoint, dropoffPoint].filter(Boolean) as GeoPoint[];
  const storeDistanceKm = position && pickupPoint ? haversineKm(position, pickupPoint) : null;
  const storeEtaMinutes = storeDistanceKm == null ? null : Math.max(1, Math.round(storeDistanceKm * 13));
  const totalPayoutMnt = visibleJobs.reduce((sum, job) => sum + Number(job.payoutMnt ?? 0), 0);
  const deliveredPayoutMnt = deliveredJobs.reduce((sum, job) => sum + Number(job.payoutMnt ?? 0), 0);
  const averagePayoutMnt = visibleJobs.length ? Math.round(totalPayoutMnt / visibleJobs.length) : 0;
  const pendingPayoutMnt = Math.max(0, totalPayoutMnt - deliveredPayoutMnt);
  const walletHistoryJobs = (deliveredJobs.length ? deliveredJobs : visibleJobs).slice(0, 4);
  // Monday to Sunday of the current week, in the phone's own time.
  const today = new Date();
  const todayIndex = (today.getDay() + 6) % 7;
  const walletWeek = ["Да", "Мя", "Лх", "Пү", "Ба", "Бя", "Ня"].map((day, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - todayIndex + index).toDateString();
    const done = (dashboard.data?.recentDeliveries ?? []).filter((delivery) => new Date(delivery.deliveredAt).toDateString() === date);
    return { day, count: done.length, payoutMnt: done.reduce((sum, delivery) => sum + Number(delivery.payoutMnt), 0) };
  });
  const walletWeekBest = Math.max(1, ...walletWeek.map((entry) => entry.payoutMnt));
  const walletWeekCount = walletWeek.reduce((sum, entry) => sum + entry.count, 0);
  const walletWeekPayoutMnt = walletWeek.reduce((sum, entry) => sum + entry.payoutMnt, 0);
  const formatWalletMoney = (value: number) => `₮${value.toLocaleString("mn-MN")}`;
  const completedDeliveriesCount = dashboard.data?.completedDeliveriesCount ?? 0;
  const ratings = dashboard.data?.ratings ?? { average: 0, count: 0, latest: [] };
  const ratingText = ratings.count ? ratings.average.toFixed(1) : "0";
  const currentTierIndex = Math.max(0, rankTiers.findIndex((tier) => completedDeliveriesCount < tier.max));
  const currentTier = rankTiers[currentTierIndex];
  const previousTierMax = currentTierIndex > 0 ? rankTiers[currentTierIndex - 1].max : 0;
  const currentRankTitle = claimedTiers.length ? rankTiers[Math.min(claimedTiers.length, rankTiers.length) - 1].title : "Цол аваагүй";
  const tierRangeSize = Number.isFinite(currentTier.max) ? currentTier.max - previousTierMax : Math.max(30, previousTierMax);
  const tierProgressPercent = Math.max(0, Math.min(100, Math.round(((completedDeliveriesCount - previousTierMax) / tierRangeSize) * 100)));
  const canClaimTier = completedDeliveriesCount >= currentTier.max && !claimedTiers.includes(currentTierIndex);

  function claimTier() {
    if (!canClaimTier) return;
    const nextClaimed = [...claimedTiers, currentTierIndex];
    setClaimedTiers(nextClaimed);
    localStorage.setItem(claimedTiersStorageKey, JSON.stringify(nextClaimed));
    showSuccessNotice(`"${currentTier.title}" цол хүртлээ! +${formatWalletMoney(currentTier.bonusMnt)}`);
  }
  const tabItems: Array<{ key: CourierTab; label: string; icon: string }> = [
    { key: "home", label: text.home, icon: "\u2302" },
    { key: "deliveries", label: text.deliveriesTab, icon: "\u25F7" },
    { key: "wallet", label: text.walletTab, icon: "$" },
    { key: "profile", label: text.profileTab, icon: "\u25CB" },
  ];
  const mapCenter = midpoint(mapPoints);
  const courierMapMarkers: RouteMapMarker[] = [
    ...(position ? [{ id: "courier", point: position, label: "Миний GPS", kind: "courier" as const }] : []),
    ...(pickupPoint ? [{ id: "pickup", point: pickupPoint, label: text.pickup, kind: "store" as const }] : []),
    ...(dropoffPoint ? [{ id: "dropoff", point: dropoffPoint, label: text.dropoff, kind: "customer" as const }] : []),
  ];
  const courierMapRoutes: RouteMapLine[] = [
    ...(position && pickupPoint ? [{ id: "to-pickup", from: position, to: pickupPoint, kind: "pickup" as const }] : []),
    ...(pickupPoint && dropoffPoint ? [{ id: "to-dropoff", from: pickupPoint, to: dropoffPoint, kind: "dropoff" as const }] : []),
  ];

  useEffect(() => {
    if (!dashboard.error || !isAuthSessionError(dashboard.error)) return;
    onLogout?.();
  }, [dashboard.error, onLogout]);

  useEffect(() => {
    // `jobs` starts as optimistic local state after actions (accept/reject/...)
    // so those feel instant, but without this it never gets reconciled with
    // fresh server data again - new offers arriving via the poll or the
    // realtime websocket silently updated `dashboard.data` while the stale
    // `jobs` snapshot kept shadowing it, so nothing showed up until a full
    // page reload reset the state. Every fresh dashboard fetch now wins.
    if (!dashboard.data) return;
    setJobs(dashboard.data.jobs);

    // Covers the pickup toast, whether the change came from this screen or a poll.
    const previousStates = previousJobStatesRef.current;
    for (const job of dashboard.data.jobs) {
      const previousState = previousStates[job.id];
      if (previousState === "PICKUP_VERIFICATION" && job.state === "PICKED_UP") {
        showSuccessNotice("Захиалга хүргэлтэнд гарлаа.");
      }
      // Belt-and-suspenders: postJobAction's own verify-dropoff handler
      // already fires this toast on success, but this state-transition
      // watch guarantees it fires every time the job reaches DELIVERED,
      // even if that specific code path is ever missed.
      if (previousState && previousState !== "DELIVERED" && job.state === "DELIVERED") {
        showSuccessNotice(text.delivered);
      }
    }
    previousJobStatesRef.current = Object.fromEntries(dashboard.data.jobs.map((job) => [job.id, job.state]));
  }, [dashboard.data]);

  useEffect(() => {
    if (!dashboard.data || profileEditing) return;
    setProfileForm(profileFromDashboard(dashboard.data));
  }, [dashboard.data, profileEditing]);

  useEffect(() => {
    // An offer lasts ten seconds, so a courier at work has to see it quickly.
    const intervalId = window.setInterval(() => {
      void refreshDashboard({ silent: true });
    }, isOnline ? 3000 : 15_000);

    return () => window.clearInterval(intervalId);
  }, [isOnline, refreshDashboard]);

  useEffect(() => {
    const intervalId = window.setInterval(() => setOfferClock(Date.now()), 250);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    if (!("geolocation" in navigator)) {
      setLocationError(text.locationDenied);
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (nextPosition) => {
        setLocationError(null);
        setPosition({
          lat: nextPosition.coords.latitude,
          lng: nextPosition.coords.longitude,
        });
      },
      () => setLocationError(text.locationDenied),
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 12000,
      },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  useEffect(() => {
    if (!isOnline || !position) return;

    const lastLocation = lastLocationPostRef.current;
    const now = Date.now();
    const movedKm = lastLocation ? haversineKm(lastLocation.point, position) : Number.POSITIVE_INFINITY;
    if (lastLocation && now - lastLocation.sentAt < 5000 && movedKm < 0.03) return;

    lastLocationPostRef.current = { point: position, sentAt: now };
    postJson("/location", {
      lat: position.lat,
      lng: position.lng,
    }).catch(() => {});
  }, [isOnline, position]);

  async function setWorkMode(nextOnline: boolean) {
    if (nextOnline === isOnline) return;

    const confirmed = window.confirm(nextOnline ? text.confirmStart : text.confirmStop);
    if (!confirmed) return;
    setActionError(null);
    if (!nextOnline) {
      setAcceptedRouteJobIds(new Set());
      setJobs((currentJobs) =>
        (currentJobs ?? visibleJobs).filter((job) => job.state === "DELIVERED"),
      );
    }

    try {
      const nextDashboard = await postJson<CourierDashboard>("/status", { online: nextOnline });
      setLocalOnline(nextDashboard.online);
      setJobs(nextOnline ? nextDashboard.jobs : nextDashboard.jobs.filter((job) => job.state === "DELIVERED"));
      if (!nextOnline) {
        setActiveTab("home");
        setAcceptedRouteJobIds(new Set());
      }
    } catch (error) {
      console.error("[courier] action failed", error);
      setActionError(error instanceof Error ? error.message : text.actionError);
    }
  }

  function toggleWorkMode() {
    void setWorkMode(!isOnline);
  }

  async function acceptJob(jobId: string) {
    setActionError(null);

    try {
      const acceptedJob = await postJson<QueueItem>(`/jobs/${jobId}/accept`);
      setAcceptedRouteJobIds((currentIds) => new Set(currentIds).add(acceptedJob.id));
      setLocalOnline(true);
      setJobs((currentJobs) =>
        (currentJobs ?? visibleJobs).map((job) => (job.id === acceptedJob.id ? acceptedJob : job)),
      );
    } catch (error) {
      console.error("[courier] action failed", error);
      setActionError(error instanceof Error ? error.message : text.actionError);
    }
  }

  function updateJob(nextJob: QueueItem) {
    setJobs((currentJobs) =>
      (currentJobs ?? visibleJobs).map((job) => (job.id === nextJob.id ? nextJob : job)),
    );
  }

  function showSuccessNotice(message: string) {
    setSuccessNotice(message);
    window.setTimeout(() => setSuccessNotice(null), 3000);
  }

  async function postJobAction(jobId: string, path: string, body?: unknown) {
    setActionError(null);

    try {
      const nextJob = await postJson<QueueItem>(`/jobs/${jobId}/${path}`, body);
      updateJob(nextJob);
      setOtpByJob((current) => ({ ...current, [jobId]: "" }));
      if (path === "verify-dropoff") showSuccessNotice(text.delivered);
    } catch (error) {
      console.error("[courier] action failed", error);
      setActionError(error instanceof Error ? error.message : text.actionError);
    }
  }

  async function rejectJob(jobId: string) {
    setActionError(null);

    try {
      const nextDashboard = await postJson<CourierDashboard>(`/jobs/${jobId}/reject`);
      setLocalOnline(nextDashboard.online);
      setJobs(nextDashboard.jobs);
    } catch (error) {
      console.error("[courier] action failed", error);
      setActionError(error instanceof Error ? error.message : text.actionError);
    }
  }

  function updateProfileField(field: keyof EmployeeProfile, value: string) {
    setProfileForm((current) => ({ ...current, [field]: value }));
  }

  function readProfilePhoto(file: File) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error ?? new Error("Profile photo read failed"));
      reader.readAsDataURL(file);
    });
  }

  async function saveProfileData(nextProfile: EmployeeProfile, closeEditor = false) {
    setProfileSaving(true);
    setProfileMessage(null);
    setActionError(null);

    try {
      const nextDashboard = await postJson<CourierDashboard>("/profile", nextProfile);
      setProfileForm(profileFromDashboard(nextDashboard));
      if (closeEditor) setProfileEditing(false);
      setProfileMessage(text.profileSaved);
      await refreshDashboard({ silent: true });
    } catch (error) {
      console.error("[courier] action failed", error);
      setActionError(error instanceof Error ? error.message : text.actionError);
    } finally {
      setProfileSaving(false);
    }
  }

  async function changeProfilePhoto(file: File | null) {
    if (!file) return;
    if (file.size > employeeProfileImageMaxBytes) {
      setProfileMessage("Зураг 600KB-аас бага байх хэрэгтэй.");
      return;
    }

    try {
      const avatarDataUrl = await readProfilePhoto(file);
      const nextProfile = { ...profileForm, avatarDataUrl };
      setProfileForm(nextProfile);
      await saveProfileData(nextProfile);
    } catch (error) {
      console.error("[courier] action failed", error);
      setActionError(error instanceof Error ? error.message : text.actionError);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await saveProfileData(profileForm, true);
  }

  return (
    <main className="courier-page role-page" data-employee-ui-build={employeeUiDeployMarker}>
      <section className={`employee-mobile-shell ${sidebarOpen ? "is-menu-open" : ""}`}>
        {successNotice && <div className="courier-success-toast">{successNotice}</div>}
        <header className="employee-app-header" data-header-version="work-mode-v7">
          <button className="employee-menu-button" onClick={() => setSidebarOpen(true)} type="button" aria-label={text.menu}>
            <span />
            <span />
            <span />
          </button>
          <div className="employee-header-work-toggle">
            <button
              aria-pressed={isOnline}
              className={`courier-order-work-button ${isOnline ? "is-working" : "is-off-work"}`}
              onClick={toggleWorkMode}
              type="button"
            >
              {isOnline ? text.stopWork : text.startWork}
            </button>
          </div>
          <div className="employee-header-actions">
            <NotificationBell className="employee-header-notifications" />
          </div>
        </header>
        <StateBlock loading={dashboard.loading} error={dashboard.error} empty={!dashboard.data}>
          {dashboard.data && (
            <>
              <div className={`employee-app-scroll ${activeTab === "home" ? "is-home-tab" : ""}`}>
              {activeTab === "home" && (
                <InteractiveRouteMap
                  className="employee-live-map"
                  initialZoom={14}
                  markers={courierMapMarkers}
                  routes={courierMapRoutes}
                  statusLabel={locationError || !position ? (locationError ?? text.locating) : undefined}
                >
                {offerJob && (
                  <article className="courier-map-request-card courier-offer-bar">
                    <div className="courier-offer-head">
                      <span className="courier-offer-icon" aria-hidden="true">▣</span>
                      <div>
                        <strong>Шинэ хүсэлт</strong>
                        <small>{typeof offerRemainingSeconds(offerJob, offerClock) === "number" ? `${offerRemainingSeconds(offerJob, offerClock)} сек` : text.urgent}</small>
                      </div>
                      <b>{offerJob.payoutMnt ?? "0"}₮</b>
                    </div>

                    <div className="courier-offer-route">
                      <p><span aria-hidden="true">{"\u25A0"}</span>{offerJob.pickupAddress ?? offerJob.name}</p>
                      <i aria-hidden="true" />
                      <p><span aria-hidden="true">{"\u25C6"}</span>{offerJob.dropoffAddress ?? text.dropoff}</p>
                    </div>

                    <div className="courier-offer-meta">
                      <span>{offerJob.routePlan?.totalKm ? `${offerJob.routePlan.totalKm} км` : offerJob.distance}</span>
                      <span>Ойролцоогоор {offerJob.routePlan?.etaMinutes ?? 12} мин</span>
                    </div>

                    <div className="courier-offer-actions">
                      <button onClick={() => rejectJob(offerJob.id)} type="button">{text.reject}</button>
                      <button disabled={offerJob.canAccept === false} onClick={() => acceptJob(offerJob.id)} type="button">{text.acceptOrder}</button>
                    </div>
                  </article>
                )}
                {routeMapJob && activePickupStates.includes(routeMapJob.state) && (
                  <article className="courier-map-request-card is-active-route">
                    <div className="courier-map-request-head">
                      <div>
                        <span>{text.pickup}</span>
                        <strong>{routeMapJob.pickupAddress ?? routeMapJob.name}</strong>
                      </div>
                      <b>{storeDistanceKm == null ? routeMapJob.distance : `${storeDistanceKm.toFixed(2)} км`}</b>
                    </div>
                    <div className="courier-map-request-meta">
                      <span>Дэлгүүр хүртэл шууд зай</span>
                      <span>Ирэх хугацаа {storeEtaMinutes ?? routeMapJob.routePlan?.etaMinutes ?? 1} мин</span>
                      <span>{position ? "Бодит GPS" : text.locating}</span>
                    </div>
                    <div className="employee-route-preview">
                      <strong>Ажилтан → Дэлгүүр чиглэл</strong>
                      <span>{routeMapJob.routePlan?.label ?? "Дэлгүүр рүү хамгийн ойр зам"}</span>
                    </div>
                    {routeMapJob.customerPhone && (
                      <div className="employee-route-contact">
                        <span>{text.customerPhone} {routeMapJob.customerPhone}</span>
                        <a href={`tel:${routeMapJob.customerPhone}`}>{text.callCustomer}</a>
                      </div>
                    )}
                    {routeMapJob.state === "ACCEPTED" && (
                      <button className="employee-full-action" onClick={() => postJobAction(routeMapJob.id, "arrive-store")} type="button">
                        {text.arrivedStore}
                      </button>
                    )}
                  </article>
                )}
                </InteractiveRouteMap>
              )}

              {activeTab === "deliveries" && (
                <section className="courier-order-experience" aria-label={text.myOrders}>
                  <div className="courier-order-search">
                    <h2>{text.myOrders}</h2>
                    <label>
                      <span aria-hidden="true">{"⌕"}</span>
                      <input
                        onChange={(event) => setOrderSearch(event.target.value)}
                        placeholder={text.searchOrders}
                        value={orderSearch}
                      />
                    </label>
                  </div>
                  <div className="courier-order-filters">
                    {[
                      { key: "active", label: "ИДЭВХТЭЙ", count: activeJobs.length },
                      { key: "completed", label: "ДУУССАН", count: deliveredJobs.length },
                    ].map((filter) => (
                      <button
                        className={orderFilter === filter.key ? "active" : ""}
                        key={filter.key}
                        onClick={() => setOrderFilter(filter.key as typeof orderFilter)}
                        type="button"
                      >
                        {filter.label}{filter.count ? ` (${filter.count})` : ""}
                      </button>
                    ))}
                  </div>
                  {closedCount ? <p className="courier-closed-count">Татгалзсан, цуцлагдсан: <b>{closedCount}</b></p> : null}
                  {!filteredJobs.length && (
                    <p className="courier-orders-empty">{orderFilter === "active" ? "Идэвхтэй захиалга алга." : "Дууссан захиалга алга."}</p>
                  )}
                </section>
              )}

              {activeTab === "deliveries" && (
                <>
              {filteredJobs.map((job, index) => (
                <article className={`employee-request-card ${job.state === "DELIVERED" ? "is-delivered" : ""}`} key={job.id}>
                  <div className="employee-request-title">
                    <span className={job.state === "OFFERED" ? "" : `status-${statusColorOf(job.state)}`}>
                      <b className="employee-request-number">#{index + 1}</b>
                      {job.state === "OFFERED" ? text.incoming : translateStatus(job.state)}
                    </span>
                    <strong>{job.payoutMnt ?? "0"} MNT</strong>
                  </div>
                  {job.createdAt && <time className="employee-request-time">{formatOrderDateTime(job.createdAt)}</time>}
                  <div className="employee-address-row">
                    <i className="pickup" />
                    <div>
                      <span>{text.pickup}</span>
                      <strong>{job.pickupAddress ?? job.name}</strong>
                    </div>
                  </div>
                  <div className="employee-address-row">
                    <i className="dropoff" />
                    <div>
                      <span>{text.dropoff}</span>
                      <strong>{job.dropoffAddress ?? text.dropoff}</strong>
                    </div>
                  </div>
                  <div className="employee-request-meta">
                    <span>{job.distance}</span>
                    {job.state !== "DELIVERED" && <span>{text.eta}</span>}
                    <span>{job.weightKg ?? 1} kg</span>
                    {typeof offerRemainingSeconds(job, offerClock) === "number" && <span>{offerRemainingSeconds(job, offerClock)}s</span>}
                    <b>{job.requiredVehicleLabel}</b>
                  </div>
                  {job.routePlan && job.state !== "DELIVERED" && (
                    <div className="employee-route-preview">
                      <strong>{job.routePlan.label}</strong>
                      <span>{job.routePlan.totalKm} км · Ирэх хугацаа {job.routePlan.etaMinutes} мин</span>
                      <small>Явган {job.routePlan.walkingMinutes} мин / Авто зам {job.routePlan.drivingMinutes} мин</small>
                    </div>
                  )}
                  {job.state === "ACCEPTED" && (
                    <button className="employee-full-action" onClick={() => postJobAction(job.id, "arrive-store")} type="button">
                      {text.arrivedStore}
                    </button>
                  )}
                  {job.state === "PICKUP_VERIFICATION" && (
                    <div className="employee-otp-panel">
                      <label>
                        {text.storeOtp}
                        <input
                          inputMode="numeric"
                          maxLength={6}
                          onChange={(event) => setOtpByJob((current) => ({ ...current, [job.id]: event.target.value.replace(/\D/g, "") }))}
                          placeholder="123456"
                          value={otpByJob[job.id] ?? ""}
                        />
                      </label>
                      <button onClick={() => postJobAction(job.id, "verify-pickup", { otp: otpByJob[job.id] })} type="button">
                        {text.verifyPickup}
                      </button>
                      <button onClick={() => postJobAction(job.id, "arrive-store")} type="button">
                        {text.resendStoreOtp}
                      </button>
                    </div>
                  )}
                  {["PICKED_UP", "IN_TRANSIT"].includes(job.state) && (
                    <button className="employee-full-action" onClick={() => postJobAction(job.id, "arrive-dropoff")} type="button">
                      {text.arrivedDropoff}
                    </button>
                  )}
                  {job.state === "ARRIVING_DROPOFF" && (
                    <div className="employee-otp-panel">
                      <label>
                        {text.customerOtp}
                        <input
                          inputMode="numeric"
                          maxLength={6}
                          onChange={(event) => setOtpByJob((current) => ({ ...current, [job.id]: event.target.value.replace(/\D/g, "") }))}
                          placeholder="123456"
                          value={otpByJob[job.id] ?? ""}
                        />
                      </label>
                      <button onClick={() => postJobAction(job.id, "verify-dropoff", { otp: otpByJob[job.id] })} type="button">
                        {text.verifyDropoff}
                      </button>
                      <button onClick={() => postJobAction(job.id, "arrive-dropoff")} type="button">
                        {text.resendStoreOtp}
                      </button>
                    </div>
                  )}
                  {job.state === "OFFERED" && (
                    <div className="courier-actions">
                      <button className="light-button" onClick={() => rejectJob(job.id)} type="button">{text.reject}</button>
                      <button className="orange-button" disabled={job.canAccept === false} onClick={() => acceptJob(job.id)} type="button">{text.acceptOrder}</button>
                    </div>
                  )}
                </article>
              ))}
                </>
              )}

              {activeTab === "wallet" && (
                <section className="employee-wallet-page" aria-label="Миний түрийвч">
                  <header className="employee-wallet-header">
                    <h2>Миний түрийвч</h2>
                    <button aria-label="Тусламж" type="button">?</button>
                  </header>

                  <section className="employee-wallet-balance-card" aria-label="Нийт үлдэгдэл">
                    <div>
                      <span>Нийт үлдэгдэл</span>
                      <strong>{formatWalletMoney(totalPayoutMnt)}</strong>
                    </div>
                    <i aria-hidden="true">$</i>
                  </section>

                  <section className="employee-wallet-breakdown" aria-label="Орлогын задаргаа">
                    <article>
                      <span>Татахад бэлэн</span>
                      <strong>{formatWalletMoney(deliveredPayoutMnt)}</strong>
                      <em style={{ width: `${totalPayoutMnt ? Math.min(100, Math.round((deliveredPayoutMnt / totalPayoutMnt) * 100)) : 0}%` }} />
                    </article>
                    <article>
                      <span>Хүлээгдэж буй</span>
                      <strong>{formatWalletMoney(pendingPayoutMnt)}</strong>
                      <em style={{ width: `${totalPayoutMnt ? Math.min(100, Math.round((pendingPayoutMnt / totalPayoutMnt) * 100)) : 0}%` }} />
                    </article>
                  </section>

                  <button className="employee-wallet-withdraw" type="button">
                    <span aria-hidden="true">$</span>
                    Данс руу татах
                  </button>

                  <section className="employee-bonus-card" aria-label={text.bonus}>
                    <div className="employee-bonus-head">
                      <div>
                        <span>{text.bonus}</span>
                        <strong>{currentRankTitle}</strong>
                      </div>
                      <b>{completedDeliveriesCount} / {Number.isFinite(currentTier.max) ? currentTier.max : previousTierMax} хүргэлт</b>
                    </div>
                    <div className="employee-bonus-progress">
                      <em style={{ width: `${tierProgressPercent}%` }} />
                    </div>
                    <div className="employee-bonus-foot">
                      <span>Дараагийн цол: <b>{currentTier.title}</b> (+{formatWalletMoney(currentTier.bonusMnt)})</span>
                      <button disabled={!canClaimTier} onClick={claimTier} type="button">
                        {canClaimTier ? "Цол авах" : `${tierProgressPercent}%`}
                      </button>
                    </div>
                  </section>

                  <section className="employee-wallet-history" aria-label="Орлогын түүх">
                    <div className="employee-wallet-section-title">
                      <h3>Орлогын түүх</h3>
                      <button type="button">Бүгдийг харах</button>
                    </div>
                    <div className="employee-wallet-transactions">
                      {walletHistoryJobs.map((job, index) => (
                        <article key={job.id}>
                          <span aria-hidden="true">▣</span>
                          <div>
                            <strong>#{index + 1}</strong>
                            <small>{job.createdAt ? formatOrderDateTime(job.createdAt) : ""}</small>
                          </div>
                          <p>
                            <b>+ {formatWalletMoney(Number(job.payoutMnt ?? averagePayoutMnt))}</b>
                            <small>{job.state === "DELIVERED" ? "Амжилттай" : "Хүлээгдэж буй"}</small>
                          </p>
                        </article>
                      ))}
                      {!walletHistoryJobs.length && <div className="employee-wallet-empty">{text.noJobs}</div>}
                    </div>
                  </section>

                  <section className="employee-wallet-weekly" aria-label="Долоо хоногийн гүйцэтгэл">
                    <h3>Долоо хоногийн гүйцэтгэл</h3>
                    <p>{walletWeekCount} хүргэлт · {formatWalletMoney(walletWeekPayoutMnt)}</p>
                    <div className="employee-week-chart">
                      {walletWeek.map((entry, index) => (
                        <div className={index === todayIndex ? "is-today" : ""} key={entry.day} title={formatWalletMoney(entry.payoutMnt)}>
                          <b>{entry.count || ""}</b>
                          <i><span style={{ height: `${Math.max(3, Math.round((entry.payoutMnt / walletWeekBest) * 100))}%` }} /></i>
                          <small>{entry.day}</small>
                        </div>
                      ))}
                    </div>
                  </section>
                </section>
              )}

              {false && activeTab === "wallet" && (
                <section className="employee-dynamic-panel" aria-label={text.walletTab}>
                  <div className="employee-panel-title">
                    <span>{text.walletTab}</span>
                    <strong>{totalPayoutMnt} MNT</strong>
                  </div>
                  <div className="employee-stat-grid">
                    <div>
                      <span>Нийт боломжит</span>
                      <strong>{totalPayoutMnt} MNT</strong>
                    </div>
                    <div>
                      <span>Дууссан хүргэлт</span>
                      <strong>{deliveredPayoutMnt} MNT</strong>
                    </div>
                    <div>
                      <span>Дундаж хөлс</span>
                      <strong>{averagePayoutMnt} MNT</strong>
                    </div>
                    <div>
                      <span>Хүлээгдэж буй</span>
                      <strong>{deliveringJobs.length + newJobs.length}</strong>
                    </div>
                  </div>
                  <div className="employee-wallet-list">
                    {visibleJobs.map((job) => (
                      <div key={job.id}>
                        <span>{job.name}</span>
                        <strong>{job.payoutMnt ?? "0"} MNT</strong>
                        <small className={`status-${statusColorOf(job.state)}`}>{translateStatus(job.state)}{job.createdAt ? ` · ${formatOrderDateTime(job.createdAt)}` : ""}</small>
                      </div>
                    ))}
                    {!visibleJobs.length && <p>{text.noJobs}</p>}
                  </div>
                </section>
              )}

              {activeTab === "profile" && (
                <section className="employee-profile-page" aria-label={text.profileTab}>
                  <header className="employee-profile-top">
                    <div className="employee-profile-avatar-wrap">
                      <button
                        className="employee-profile-avatar"
                        disabled={profileSaving}
                        onClick={() => profilePhotoInputRef.current?.click()}
                        type="button"
                        aria-label={text.choosePhoto}
                      >
                        {profileForm.avatarDataUrl ? <img alt="" src={profileForm.avatarDataUrl} /> : (dashboard.data.employeeName ?? text.title).slice(0, 1)}
                      </button>
                      <input
                        ref={profilePhotoInputRef}
                        accept="image/*"
                        className="employee-profile-avatar-input"
                        onChange={(event) => {
                          void changeProfilePhoto(event.target.files?.[0] ?? null);
                          event.target.value = "";
                        }}
                        type="file"
                      />
                      <em>{dashboard.data.employeeName}</em>
                      <b>{ratingText} ★</b>
                    </div>
                    <div>
                      <span>Хүргэлтийн ажилтан</span>
                      <h2>{dashboard.data.employeeName}</h2>
                      <p>{dashboard.data.vehicleLabel}</p>
                    </div>
                    <button className="employee-profile-edit-toggle" onClick={() => setProfileEditing((current) => !current)} type="button">
                      {profileEditing ? text.cancel : text.editProfile}
                    </button>
                  </header>

                  {profileEditing && (
                    <form className="employee-profile-edit-form" onSubmit={saveProfile}>
                      <label className="employee-profile-photo-field">
                        <span>{text.choosePhoto}</span>
                        <input accept="image/*" onChange={(event) => changeProfilePhoto(event.target.files?.[0] ?? null)} type="file" />
                      </label>
                      <div>
                        <label>
                          {text.lastName}
                          <input onChange={(event) => updateProfileField("lastName", event.target.value)} required value={profileForm.lastName} />
                        </label>
                        <label>
                          {text.firstName}
                          <input onChange={(event) => updateProfileField("firstName", event.target.value)} required value={profileForm.firstName} />
                        </label>
                        <label>
                          {text.phoneNumber}
                          <input inputMode="tel" onChange={(event) => updateProfileField("phone", event.target.value)} required value={profileForm.phone} />
                        </label>
                        <label>
                          {text.email}
                          <input onChange={(event) => updateProfileField("email", event.target.value)} required type="email" value={profileForm.email} />
                        </label>
                        <label>
                          {text.age}
                          <input min={18} onChange={(event) => updateProfileField("age", event.target.value)} required type="number" value={profileForm.age} />
                        </label>
                        <label>
                          {text.gender}
                          <select onChange={(event) => updateProfileField("gender", event.target.value)} required value={profileForm.gender}>
                            <option value="">Сонгох</option>
                            <option value="male">Эрэгтэй</option>
                            <option value="female">Эмэгтэй</option>
                            <option value="other">Бусад</option>
                          </select>
                        </label>
                        <label className="employee-profile-wide-field">
                          {text.homeAddress}
                          <input onChange={(event) => updateProfileField("homeAddress", event.target.value)} required value={profileForm.homeAddress} />
                        </label>
                        <label className="employee-profile-wide-field">
                          {text.emergencyPhones}
                          <input onChange={(event) => updateProfileField("emergencyPhones", event.target.value)} required value={profileForm.emergencyPhones} />
                        </label>
                        <label>
                          {text.vehicle}
                          <select onChange={(event) => updateProfileField("vehicleType", event.target.value)} value={profileForm.vehicleType ?? "MOPED"}>
                            {vehicleOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                          </select>
                        </label>
                        <label>
                          {text.vehiclePlate}
                          <input onChange={(event) => updateProfileField("vehiclePlate", event.target.value)} placeholder="УБА 0000" value={profileForm.vehiclePlate ?? ""} />
                        </label>
                      </div>
                      {profileMessage && <p className="employee-profile-edit-message">{profileMessage}</p>}
                      <button className="employee-full-action" disabled={profileSaving} type="submit">
                        {profileSaving ? "Түр хүлээнэ үү..." : text.saveProfile}
                      </button>
                    </form>
                  )}

                  <section className="employee-profile-rating-card" aria-label="Үнэлгээ">
                    <div>
                      <span>Дундаж үнэлгээ</span>
                      <strong>{ratingText}</strong>
                      <small>{ratings.count} үнэлгээ</small>
                    </div>
                    <div className="employee-profile-stars" aria-label={`${ratingText} од`}>
                      <span style={{ "--rated": `${ratings.average * 20}%` } as CSSProperties}>★★★★★</span>
                    </div>
                  </section>

                  <section className="employee-profile-metrics" aria-label="Гүйцэтгэл">
                    <article>
                      <span>Дууссан</span>
                      <strong>{deliveredJobs.length}</strong>
                    </article>
                    <article>
                      <span>Идэвхтэй</span>
                      <strong>{activeJobs.length}</strong>
                    </article>
                    <article>
                      <span>Орлого</span>
                      <strong>{formatWalletMoney(totalPayoutMnt)}</strong>
                    </article>
                  </section>

                  <section className="employee-profile-info" aria-label="Бүртгэлийн мэдээлэл">
                    <div>
                      <span>{text.identity}</span>
                      <strong className={isVerified ? "is-verified" : ""}>{isVerified ? "Баталгаажсан" : dashboard.data.verificationStatus}</strong>
                    </div>
                    <div>
                      <span>Ажлын төлөв</span>
                      <strong>{isOnline ? text.working : text.offWork}</strong>
                    </div>
                    {!isVerified && <p>{dashboard.data.verificationText}</p>}
                  </section>

                  <section className="employee-profile-info employee-verification-audit" aria-label="Verification log">
                    {(dashboard.data.verificationLogs ?? []).slice(0, 5).map((log) => (
                      <div key={log.id}>
                        <span>{log.type === "face" ? "Царай" : "Бичиг баримт"}</span>
                        <strong className={log.status.endsWith("_VERIFIED") ? "is-verified" : ""}>{log.status.endsWith("_VERIFIED") ? "Баталгаажсан" : log.status}</strong>
                        <small>{formatOrderDateTime(log.createdAt)}</small>
                      </div>
                    ))}
                    {!(dashboard.data.verificationLogs ?? []).length && <p>Verification log хоосон байна.</p>}
                  </section>

                  <section className="employee-profile-reviews" aria-label="Сүүлийн үнэлгээ">
                    <div className="employee-profile-section-title">
                      <h3>Сүүлийн үнэлгээ</h3>
                    </div>
                    {ratings.latest.map((rating) => (
                      <article key={rating.id}>
                        <span>Х</span>
                        <div>
                          <strong>{rating.comment || "Хэрэглэгч"}</strong>
                          <small>{rating.storeName} · {formatOrderDateTime(rating.createdAt)}</small>
                        </div>
                        <b>{rating.score} ★</b>
                      </article>
                    ))}
                    {!ratings.latest.length && <p>Одоогоор үнэлгээ алга. Хэрэглэгч хүргэлтээ үнэлэхэд энд харагдана.</p>}
                  </section>

                  {onLogout && <button className="employee-profile-logout" onClick={onLogout} type="button">{text.logout}</button>}
                </section>
              )}

              {false && activeTab === "profile" && (
                <section className="employee-dynamic-panel" aria-label={text.profileTab}>
                  <div className="employee-profile-summary">
                    <span>{(dashboard.data!.employeeName ?? text.title).slice(0, 1)}</span>
                    <div>
                      <strong>{dashboard.data!.employeeName}</strong>
                      <small>{dashboard.data!.vehicleLabel}</small>
                    </div>
                  </div>
                  <div className="employee-stat-grid">
                    <div>
                      <span>{text.identity}</span>
                      <strong>{dashboard.data!.verificationStatus}</strong>
                    </div>
                    <div>
                      <span>Ажлын төлөв</span>
                      <strong>{isOnline ? text.working : text.offWork}</strong>
                    </div>
                    <div>
                      <span>{text.deliveriesTab}</span>
                      <strong>{visibleJobs.length}</strong>
                    </div>
                    <div>
                      <span>{text.deliveredOrders}</span>
                      <strong>{deliveredJobs.length}</strong>
                    </div>
                  </div>
                  <p className="employee-profile-note">{dashboard.data!.verificationText}</p>
                  {onLogout && <button className="employee-full-action" onClick={onLogout} type="button">{text.logout}</button>}
                </section>
              )}
              </div>
              <nav className="courier-bottom-nav" aria-label={text.title}>
                {tabItems.map((item) => (
                  <button
                    className={activeTab === item.key ? "active" : ""}
                    key={item.key}
                    onClick={() => setActiveTab(item.key)}
                    type="button"
                  >
                    <span aria-hidden="true">
                      {item.key === "profile" ? (
                        <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
                          <circle cx="12" cy="8" r="4" />
                          <path d="M4 20c0-4.4 3.6-7 8-7s8 2.6 8 7" />
                        </svg>
                      ) : item.icon}
                    </span>
                    {item.label}
                  </button>
                ))}
              </nav>
            </>
          )}
        </StateBlock>
        {sidebarOpen && (
          <div className="employee-menu-layer">
            <button className="employee-drawer-backdrop" onClick={() => setSidebarOpen(false)} type="button" aria-label="Close menu" />
            <aside className="employee-drawer open" aria-hidden={false}>
              <div className="employee-drawer-brand">
                <BrandLogo showText size={32} />
                <span className="employee-drawer-subtitle">{dashboard.data?.employeeName ?? text.title}</span>
              </div>
              {tabItems.map((item) => (
                <button
                  className={activeTab === item.key ? "active" : ""}
                  key={item.key}
                  onClick={() => {
                    setActiveTab(item.key);
                    setSidebarOpen(false);
                  }}
                  type="button"
                >
                  {item.label}
                </button>
              ))}
              <button
                onClick={() => {
                  setActiveTab("wallet");
                  setSidebarOpen(false);
                }}
                type="button"
              >
                {text.bonus}
              </button>
              <button
                onClick={() => {
                  setActiveTab("profile");
                  setSidebarOpen(false);
                }}
                type="button"
              >
                {text.settings}
              </button>
              {onLogout && <button onClick={onLogout} type="button">{text.logout}</button>}
            </aside>
          </div>
        )}
      </section>
    </main>
  );
}
