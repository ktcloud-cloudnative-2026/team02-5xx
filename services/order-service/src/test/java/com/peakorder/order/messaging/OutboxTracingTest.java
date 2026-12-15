package com.peakorder.order.messaging;

import static org.assertj.core.api.Assertions.assertThat;

import io.micrometer.observation.Observation;
import io.micrometer.observation.ObservationRegistry;
import io.micrometer.observation.transport.SenderContext;
import io.micrometer.tracing.Span;
import io.micrometer.tracing.Tracer;
import io.micrometer.tracing.handler.DefaultTracingObservationHandler;
import io.micrometer.tracing.handler.PropagatingSenderTracingObservationHandler;
import io.micrometer.tracing.otel.bridge.OtelCurrentTraceContext;
import io.micrometer.tracing.otel.bridge.OtelPropagator;
import io.micrometer.tracing.otel.bridge.OtelTracer;
import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator;
import io.opentelemetry.context.propagation.ContextPropagators;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

class OutboxTracingTest {

  private final SdkTracerProvider provider = SdkTracerProvider.builder().build();
  private final io.opentelemetry.api.trace.Tracer otel = provider.get("test");
  private final Tracer tracer = new OtelTracer(otel, new OtelCurrentTraceContext(), event -> {});
  private final OtelPropagator propagator =
      new OtelPropagator(ContextPropagators.create(W3CTraceContextPropagator.getInstance()), otel);
  private final OutboxTracing tracing = new OutboxTracing(tracer, propagator);

  @AfterEach
  void close() {
    provider.close();
  }

  @Test
  void capture_returns_the_traceparent_of_the_current_span() {
    Span request = tracer.nextSpan().name("request").start();
    try (Tracer.SpanInScope ignored = tracer.withSpan(request)) {
      assertThat(tracing.capture(1L)).contains(request.context().traceId());
    } finally {
      request.end();
    }
  }

  @Test
  void capture_returns_null_without_a_span() {
    assertThat(tracing.capture(1L)).isNull();
  }

  /** 주기 작업 observation 안에서 발행해도, RabbitMQ 발행 observation은 저장해 둔 Trace를 이어야 한다. */
  @Test
  void a_send_observation_inside_a_scheduled_task_continues_the_stored_trace() {
    ObservationRegistry registry = ObservationRegistry.create();
    registry
        .observationConfig()
        .observationHandler(new PropagatingSenderTracingObservationHandler<>(tracer, propagator))
        .observationHandler(new DefaultTracingObservationHandler(tracer));
    String stored = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
    Map<String, String> headers = new HashMap<>();

    Observation.createNotStarted("task", registry)
        .observe(
            () ->
                tracing.publishWithin(
                    stored,
                    () -> {
                      SenderContext<Map<String, String>> context = new SenderContext<>(Map::put);
                      context.setCarrier(headers);
                      Observation.createNotStarted("send", () -> context, registry)
                          .observe(() -> {});
                    }));

    assertThat(headers.get("traceparent")).contains("0af7651916cd43dd8448eb211c80319c");
  }

  @Test
  void a_row_without_trace_parent_is_published_as_before() {
    boolean[] published = {false};

    tracing.publishWithin(null, () -> published[0] = true);

    assertThat(published[0]).isTrue();
  }
}
