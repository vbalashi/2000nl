type Env = Readonly<Record<string, string | undefined>>;

export function billingRehearsalUser(env: Env) {
  const user = env.PADDLE_REHEARSAL_USER_ID;
  return env.DEPLOYMENT_ENV === "staging" && env.PADDLE_REHEARSAL_ENABLED === "true" &&
    user && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(user) ? user : null;
}

export function canUseNewBilling(env: Env, userId: string) {
  return env.DEPLOYMENT_ENV === "production" || billingRehearsalUser(env) === userId;
}
