package com.peakorder.payment.config;

import io.micrometer.tracing.exporter.FinishedSpan;
import io.micrometer.tracing.exporter.SpanExportingPredicate;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** 분산 추적에서 내보내지 않을 span을 고른다(ADR 0002). Observation은 끄지 않으므로 지표에는 영향이 없다. */
@Configuration
public class TracingConfig {

  @Bean
  SpanExportingPredicate noiseSpanFilter() {
    return span -> !isActuator(span);
  }

  private static boolean isActuator(FinishedSpan span) {
    String url = span.getTags().get("http.url");
    return url != null && url.contains("/actuator");
  }
}
