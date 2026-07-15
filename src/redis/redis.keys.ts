export const DRIVERS_GEO_KEY = "drivers:geo";
export const DRIVERS_STATUS_KEY = "drivers:status";

export const rideStatusKey = (rideId: string) => `ride:${rideId}:status`;
export const rideAssignedKey = (rideId: string) => `ride:${rideId}:assigned`;
export const rideRoundKey = (rideId: string) => `ride:${rideId}:round`;
export const rideOfferKey = (rideId: string, driverId: string) =>
  `ride:${rideId}:offer:${driverId}`;
