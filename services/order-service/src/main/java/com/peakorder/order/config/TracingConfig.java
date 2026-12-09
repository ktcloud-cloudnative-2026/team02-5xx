package com.peakorder.order.config;

import io.micrometer.tracing.exporter.FinishedSpan;
import io.micrometer.tracing.exporter.SpanExportingPredicate;
import java.util.Set;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** 분산 추적에서 내보내지 않을 span을 고른다(ADR 0002). Observation은 끄지 않으므로 지표에는 영향이 없다. */
@Configuration
public class TracingConfig {

  /** 짧은 주기로 도는 작업. 할 일이 없어도 Trace가 쌓이므로 내보내지 않는다. */
  private static final Set<String> EXCLUDED_TASKS =
      Set.of(
          "task cancelFollowUpScheduler.run",
          "task cookingHealthChecker.check",
          "task outboxRelayScheduler.relay");

  @Bean
  SpanExportingPredicate noiseSpanFilter() {
    return span -> !isActuator(span) && !EXCLUDED_TASKS.contains(span.getName());
  }

  private static boolean isActuator(FinishedSpan span) {
    String url = span.getTags().get("http.url");
    return url != null && url.contains("/actuator");
  }
}
