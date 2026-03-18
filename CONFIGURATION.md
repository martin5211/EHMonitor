# EH Monitor - Configuration Reference

Copy the settings you need into your `.vscode/settings.json`, or use the command **EH Monitor: Configure Settings** to populate them interactively.

## Cache Provider

Select which cache library to monitor: `"ehcache"` (default) or `"caffeine"`.

| Value | Description |
|-------|-------------|
| `ehcache` | Monitor EHCache 2.x or 3.x (auto-detected via JMX) |
| `caffeine` | Monitor Caffeine cache via JMX |

```json
{
  "ehMonitor.cacheProvider": "ehcache"
}
```

When set to `"ehcache"` in JMX mode, the extension auto-detects EHCache version. If no EHCache MBeans are found, it falls back to Caffeine auto-detection.

## Mode

Monitoring mode: `"jmx"`, `"custom"`, or `"mapped"`.

| Value | Description |
|-------|-------------|
| `jmx` | Connect via JMX to a running Java process |
| `custom` | HTTP GET returning JSON with cache metrics |
| `mapped` | HTTP GET with regex patterns to extract fields |

```json
{
  "ehMonitor.mode": "jmx"
}
```

## JMX Settings (mode: `jmx`)

| Setting | Default | Description |
|---------|---------|-------------|
| `ehMonitor.jmx.host` | `"localhost"` | Host running the JMX-enabled Java process |
| `ehMonitor.jmx.port` | `9999` | JMX remote port (must match `-Dcom.sun.management.jmxremote.port`) |

```json
{
  "ehMonitor.mode": "jmx",
  "ehMonitor.jmx.host": "localhost",
  "ehMonitor.jmx.port": 9999
}
```

## HTTP Endpoint Settings (mode: `custom` or `mapped`)

| Setting | Default | Description |
|---------|---------|-------------|
| `ehMonitor.endpoint.url` | `""` | URL to GET cache metrics from |

```json
{
  "ehMonitor.mode": "custom",
  "ehMonitor.endpoint.url": "http://localhost:8080/cache/metrics"
}
```

The `custom` mode expects the endpoint to return JSON in this format:

```json
{
  "myCache": {
    "hits": 100,
    "misses": 20,
    "puts": 50,
    "removals": 5,
    "evictions": 2,
    "expirations": 3,
    "size": 43,
    "heapBytes": 1024,
    "offHeapBytes": 0,
    "diskBytes": 0,
    "averageGetTime": 0.5
  }
}
```

## Regex Mapping (mode: `mapped` only)

Each key is a `CacheMetrics` field name, each value is a regex with one capture group that extracts the numeric value.

**Supported fields:** `hitCount`, `missCount`, `putCount`, `removalCount`, `evictionCount`, `expirationCount`, `size`, `heapBytes`, `offHeapBytes`, `diskBytes`, `averageGetTime`

```json
{
  "ehMonitor.mode": "mapped",
  "ehMonitor.endpoint.url": "http://localhost:8080/cache/stats",
  "ehMonitor.endpoint.mapping": {
    "hitCount": "\"hits\"\\s*:\\s*(\\d+)",
    "missCount": "\"misses\"\\s*:\\s*(\\d+)",
    "putCount": "\"puts\"\\s*:\\s*(\\d+)",
    "removalCount": "\"removals\"\\s*:\\s*(\\d+)",
    "evictionCount": "\"evictions\"\\s*:\\s*(\\d+)",
    "expirationCount": "\"expirations\"\\s*:\\s*(\\d+)",
    "size": "\"size\"\\s*:\\s*(\\d+)",
    "heapBytes": "\"heapBytes\"\\s*:\\s*(\\d+)",
    "offHeapBytes": "\"offHeapBytes\"\\s*:\\s*(\\d+)",
    "diskBytes": "\"diskBytes\"\\s*:\\s*(\\d+)",
    "averageGetTime": "\"avgTime\"\\s*:\\s*([\\d.]+)"
  }
}
```

## Polling

| Setting | Default | Description |
|---------|---------|-------------|
| `ehMonitor.pollInterval` | `2000` | How often to fetch metrics, in milliseconds (minimum: 500) |

```json
{
  "ehMonitor.pollInterval": 2000
}
```

## Cache Filter

Whitelist of cache names to display. An empty array shows all caches.

```json
{
  "ehMonitor.cacheFilter": ["sessions", "users", "products"]
}
```

## Spring Boot Endpoint for EHCache 3.x

The following Spring `@RestController` exposes EHCache 3.x statistics in the JSON format expected by `custom` mode. Add it to your Spring Boot application:

```java
import java.util.LinkedHashMap;
import java.util.Map;

import org.ehcache.CacheManager;
import org.ehcache.core.spi.service.StatisticsService;
import org.ehcache.core.statistics.CacheStatistics;
import org.ehcache.core.statistics.TierStatistics;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class EhCacheMetricsController {

    private final CacheManager cacheManager;
    private final StatisticsService statisticsService;

    public EhCacheMetricsController(CacheManager cacheManager,
                                    StatisticsService statisticsService) {
        this.cacheManager = cacheManager;
        this.statisticsService = statisticsService;
    }

    @GetMapping("/cache/metrics")
    public Map<String, Object> metrics() {
        Map<String, Object> result = new LinkedHashMap<>();

        for (String alias : statisticsService.getKnownCaches()) {
            CacheStatistics stats = statisticsService.getCacheStatistics(alias);

            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("hits", stats.getCacheHits());
            entry.put("misses", stats.getCacheMisses());
            entry.put("puts", stats.getCachePuts());
            entry.put("removals", stats.getCacheRemovals());
            entry.put("evictions", stats.getCacheEvictions());
            entry.put("expirations", stats.getCacheExpirations());

            TierStatistics heap = stats.getTierStatistics().get("OnHeap");
            TierStatistics offHeap = stats.getTierStatistics().get("OffHeap");
            TierStatistics disk = stats.getTierStatistics().get("Disk");

            entry.put("size", heap != null ? heap.getMappings() : 0);
            entry.put("heapBytes", heap != null ? heap.getOccupiedByteSize() : 0);
            entry.put("offHeapBytes", offHeap != null ? offHeap.getOccupiedByteSize() : 0);
            entry.put("diskBytes", disk != null ? disk.getOccupiedByteSize() : 0);
            entry.put("averageGetTime", stats.getCacheAverageGetTime());

            result.put(alias, entry);
        }

        return result;
    }
}
```

This produces the exact JSON format EH Monitor expects:

```json
{
  "sessions": {
    "hits": 1520,
    "misses": 130,
    "puts": 300,
    "removals": 10,
    "evictions": 0,
    "expirations": 5,
    "size": 285,
    "heapBytes": 45600,
    "offHeapBytes": 0,
    "diskBytes": 0,
    "averageGetTime": 0.42
  }
}
```

Then configure VS Code:

```json
{
  "ehMonitor.mode": "custom",
  "ehMonitor.endpoint.url": "http://localhost:8080/cache/metrics",
  "ehMonitor.pollInterval": 2000
}
```

**Prerequisites:**
- EHCache 3.x with JSR-107 (JCache) integration
- Statistics enabled on the cache: `.withService(CacheConfiguration.statisticsEnabled())`
  or via XML: `<ehcache:cache ... uses-template="stats-enabled">`
- Spring Boot with `spring-boot-starter-cache` and `ehcache` on the classpath

## Spring Boot Endpoint for Caffeine

The following Spring `@RestController` exposes Caffeine cache statistics in the JSON format expected by `custom` mode:

```java
import java.util.LinkedHashMap;
import java.util.Map;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.stats.CacheStats;
import org.springframework.cache.CacheManager;
import org.springframework.cache.caffeine.CaffeineCache;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class CaffeineCacheMetricsController {

    private final CacheManager cacheManager;

    public CaffeineCacheMetricsController(CacheManager cacheManager) {
        this.cacheManager = cacheManager;
    }

    @GetMapping("/cache/metrics")
    public Map<String, Object> metrics() {
        Map<String, Object> result = new LinkedHashMap<>();

        for (String name : cacheManager.getCacheNames()) {
            CaffeineCache springCache = (CaffeineCache) cacheManager.getCache(name);
            if (springCache == null) continue;

            Cache<Object, Object> nativeCache = springCache.getNativeCache();
            CacheStats stats = nativeCache.stats();

            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("hits", stats.hitCount());
            entry.put("misses", stats.missCount());
            entry.put("evictions", stats.evictionCount());
            entry.put("size", nativeCache.estimatedSize());

            result.put(name, entry);
        }

        return result;
    }
}
```

**Prerequisites:**
- Caffeine with `recordStats()` enabled
- Spring Boot with `spring-boot-starter-cache` and `caffeine` on the classpath

## Caffeine + Custom Mode Example

```json
{
  "ehMonitor.cacheProvider": "caffeine",
  "ehMonitor.mode": "custom",
  "ehMonitor.endpoint.url": "http://localhost:8080/cache/metrics",
  "ehMonitor.pollInterval": 2000
}
```

## Full Example

All settings combined for JMX mode:

```json
{
  "ehMonitor.mode": "jmx",
  "ehMonitor.jmx.host": "localhost",
  "ehMonitor.jmx.port": 9999,
  "ehMonitor.pollInterval": 2000,
  "ehMonitor.cacheFilter": []
}
```

All settings combined for mapped mode:

```json
{
  "ehMonitor.mode": "mapped",
  "ehMonitor.endpoint.url": "http://localhost:8080/cache/stats",
  "ehMonitor.endpoint.mapping": {
    "hitCount": "\"hits\"\\s*:\\s*(\\d+)",
    "missCount": "\"misses\"\\s*:\\s*(\\d+)",
    "size": "\"size\"\\s*:\\s*(\\d+)",
    "averageGetTime": "\"avgTime\"\\s*:\\s*([\\d.]+)"
  },
  "ehMonitor.pollInterval": 3000,
  "ehMonitor.cacheFilter": ["sessions"]
}
```
