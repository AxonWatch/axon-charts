// Compiled by packaging.test.mjs against the generated declarations to lock
// public TypeScript compatibility (including DataManager.updateLastBar(): void).
import {
  createChart,
  DataManager,
  Bar,
  DrawingChangeEvent,
  DrawingChangePhase,
  ChartOptions
} from '../dist/index.js';

const chart = createChart(document.body);

chart.onDrawingChange = (e: DrawingChangeEvent): boolean => {
  const p: DrawingChangePhase = e.phase;
  if (p === 'delete') return e.after === null && e.handle === null;
  if (p === 'end') return e.drawing.price !== undefined;
  return true;
};
chart.replaceDrawing('d1', { id: 'd1', type: 'hline', price: 100, color: '#ffffff', data: { label: 'L', locked: false } });
chart.setOptions({ drawing: { pillAlign: 'left' } });
// @ts-expect-error invalid pillAlign value must remain rejected
chart.setOptions({ drawing: { pillAlign: 'center' } });

// DataManager is public: subclass overrides preserve the original void signature.
class CustomDataManager extends DataManager {
  override updateLastBar(bar: Bar): void {
    super.updateLastBar(bar);
  }
  override appendBar(bar: Bar): void {
    super.appendBar(bar);
  }
}
const dm = new CustomDataManager(10);
const bars: Bar[] = [{ time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: null as unknown as number }];
dm.updateLastBar(bars[0]);
dm.appendBar(bars[0]);

const opts: ChartOptions = { drawing: { pillAlign: 'right' }, timeScale: { timezone: 'UTC' } };
void opts;
