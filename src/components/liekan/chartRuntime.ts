let cachedEcharts: Promise<typeof import('echarts')> | undefined;

export function loadEcharts() {
  if (!cachedEcharts) {
    cachedEcharts = (async () => {
      const echarts = await import('echarts');
      await import('echarts/theme/v5.js');
      return echarts;
    })().catch(error => {
      cachedEcharts = undefined;
      throw error;
    });
  }
  return cachedEcharts;
}
