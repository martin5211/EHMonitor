import { EndpointMapping } from '../src/monitorController';

describe('Regex Mapping', () => {
  it('should extract values using regex patterns', () => {
    const mapping: EndpointMapping = {
      hitCount: 'hits=(\\d+)',
      missCount: 'misses=(\\d+)',
      size: 'size=(\\d+)'
    };

    const body = 'hits=42 misses=8 size=100 extra=999';

    for (const [field, pattern] of Object.entries(mapping)) {
      const match = body.match(new RegExp(pattern));
      expect(match).not.toBeNull();
      expect(match![1]).toBeTruthy();
    }

    const hitMatch = body.match(new RegExp(mapping.hitCount));
    expect(parseInt(hitMatch![1])).toBe(42);
  });

  it('should handle non-matching patterns gracefully', () => {
    const mapping: EndpointMapping = { hitCount: 'hits=(\\d+)' };
    const body = 'no match here';
    const match = body.match(new RegExp(mapping.hitCount));
    expect(match).toBeNull();
  });

  it('should handle complex regex patterns', () => {
    const mapping: EndpointMapping = {
      hitCount: '"hits"\\s*:\\s*(\\d+)',
      averageGetTime: '"avgTime"\\s*:\\s*([\\d.]+)'
    };

    const body = '{"hits": 999, "avgTime": 1.234}';
    const hitMatch = body.match(new RegExp(mapping.hitCount));
    expect(parseInt(hitMatch![1])).toBe(999);

    const timeMatch = body.match(new RegExp(mapping.averageGetTime));
    expect(parseFloat(timeMatch![1])).toBeCloseTo(1.234);
  });
});
