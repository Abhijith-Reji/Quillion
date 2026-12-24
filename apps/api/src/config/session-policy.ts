export const AUTO_LOGOUT_MIN_MINUTES = 5;
export const AUTO_LOGOUT_MAX_MINUTES = 240;
export const AUTO_LOGOUT_DEFAULT_MINUTES = 30;

export const AUTO_LOGOUT_LIMITS = {
  min_minutes: AUTO_LOGOUT_MIN_MINUTES,
  max_minutes: AUTO_LOGOUT_MAX_MINUTES,
  default_minutes: AUTO_LOGOUT_DEFAULT_MINUTES,
} as const;
