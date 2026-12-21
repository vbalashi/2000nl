import { afterEach, expect, test, vi } from 'vitest';
const { rpc, abortSignal } = vi.hoisted(() => ({ rpc: vi.fn(), abortSignal: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc } }));
import { fetchEnabledCuratedTrainingListIds } from '@/lib/training/material/curatedTraining';
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });
test('curated material request times out and can succeed on retry', async () => {
  vi.useFakeTimers();
  rpc.mockReturnValue({abortSignal});
  abortSignal.mockImplementationOnce((signal: AbortSignal) => new Promise(resolve => {
    signal.addEventListener('abort', () => resolve({data:null,error:new Error('timeout')}), {once:true});
  })).mockResolvedValueOnce({data:[{id:'demo'}],error:null});
  const failed = fetchEnabledCuratedTrainingListIds('nl');
  const rejected = expect(failed).rejects.toThrow('timeout');
  await vi.advanceTimersByTimeAsync(10_000);
  await rejected;
  await expect(fetchEnabledCuratedTrainingListIds('nl')).resolves.toEqual(['demo']);
  expect(rpc).toHaveBeenCalledTimes(2);
});
