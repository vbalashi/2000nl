import type { AuthenticatedSupabase } from "@/lib/platform/serverSupabase";
import { availabilityRpcScope, parseTrainingAvailability, type TrainingAvailabilityRecipe } from "./model";

export async function readRecipeAvailability(auth: AuthenticatedSupabase, recipe: TrainingAvailabilityRecipe, signal: AbortSignal) {
  const { data, error } = await auth.supabase.rpc("read_training_recipe_availability_v1", {
    p_user_id: auth.user.id, ...availabilityRpcScope(recipe),
  }).abortSignal(signal);
  return error ? null : parseTrainingAvailability(data);
}
