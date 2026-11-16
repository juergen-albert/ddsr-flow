import { describe, expect, it } from 'vitest';
import { compileOcl, nowOf, OclError } from '../dist/index.js';

describe('OCL (bundled)', () => {
  it('evaluates over plain JSON with msg as a variable', async () => {
    const c = await compileOcl('self.onOff and msg.before = false');
    expect(c.evaluate({ onOff: true }, { msg: { before: false } })).toBe(true);
    expect(c.evaluate({ onOff: false }, { msg: { before: false } })).toBe(false);
  });

  it("understands Mark's now() through the now variable", async () => {
    const c = await compileOcl('self.occupancy.occupied and (now().hour >= 22 or now().hour < 6)');
    const night = nowOf(new Date(2026, 10, 16, 23, 5));
    const day = nowOf(new Date(2026, 10, 16, 12, 0));
    expect(c.evaluate({ occupancy: { occupied: true } }, { now: night })).toBe(true);
    expect(c.evaluate({ occupancy: { occupied: true } }, { now: day })).toBe(false);
  });

  it("understands Mark's @pre through the previous variable", async () => {
    const c = await compileOcl('self.occupancy.occupied and not self.occupancy.occupied@pre');
    expect(c.evaluate({ occupancy: { occupied: true } }, { previous: { occupancy: { occupied: false } } })).toBe(true);
    expect(c.evaluate({ occupancy: { occupied: true } }, { previous: { occupancy: { occupied: true } } })).toBe(false);
  });

  it('has collections', async () => {
    expect((await compileOcl('Sequence{1,2,3}->select(x | x > 1)->size()')).evaluate({})).toBe(2);
  });

  it('reports parse errors', async () => {
    await expect(compileOcl('self.onOff and')).rejects.toThrow(OclError);
  });

  it('knows Monday as day 1', () => {
    expect(nowOf(new Date(2026, 10, 16, 8, 0))).toMatchObject({ dayOfWeek: 1, isWeekend: false, timeOfDay: '08:00', date: '2026-11-16' });
  });
});
