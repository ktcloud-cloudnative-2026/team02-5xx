package com.peakorder.order.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import io.micrometer.tracing.exporter.FinishedSpan;
import io.micrometer.tracing.exporter.SpanExportingPredicate;
import java.util.Map;
import org.junit.jupiter.api.Test;

class TracingConfigTest {

  private final SpanExportingPredicate filter = new TracingConfig().noiseSpanFilter();

  @Test
  void actuator_요청_span은_내보내지_않는다() {
    assertThat(
            filter.isExportable(span("http get", Map.of("http.url", "/actuator/health/liveness"))))
        .isFalse();
  }

  @Test
  void 업무_요청_span은_내보낸다() {
    assertThat(filter.isExportable(span("http get", Map.of("http.url", "/api/v1/menus")))).isTrue();
  }

  @Test
  void 주기_작업_span은_내보내지_않는다() {
    assertThat(filter.isExportable(span("task cancelFollowUpScheduler.run", Map.of()))).isFalse();
    assertThat(filter.isExportable(span("task cookingHealthChecker.check", Map.of()))).isFalse();
    assertThat(filter.isExportable(span("task outboxRelayScheduler.relay", Map.of()))).isFalse();
  }

  private static FinishedSpan span(String name, Map<String, String> tags) {
    FinishedSpan span = mock(FinishedSpan.class);
    when(span.getName()).thenReturn(name);
    when(span.getTags()).thenReturn(tags);
    return span;
  }
}
