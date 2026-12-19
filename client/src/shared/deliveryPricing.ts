// First 3 km included; walking is capped at 10,000 MNT.
export function deliveryPrice(distanceKm: number, deliveryType: string) {
  if (!Number.isFinite(distanceKm) || distanceKm < 0 || distanceKm > 100) return null;
  const extraKm = Math.max(0, distanceKm - 3);
  const foot = Math.min(10000, 5000 + Math.ceil(extraKm) * 1000);
  const car = 9000 + Math.ceil(extraKm) * 1000;
  if (deliveryType === "foot") return foot;
  if (deliveryType === "car") return car;
  return (foot + car) / 2;
}
