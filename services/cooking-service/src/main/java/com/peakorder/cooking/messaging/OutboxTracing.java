package com.peakorder.cooking.messaging;

import io.micrometer.tracing.Span;
import io.micrometer.tracing.Tracer;
import io.micrometer.tracing.propagation.Propagator;
import java.util.HashMap;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * outbox를 거치는 구간의 추적 정보를 잇는다(#617, ADR 0002). 저장할 때 W3C {@code traceparent}를 담아 두고, 발행할 때 그 값을 부모로
 * 하는 span 안에서 보낸다. 메시지 본문은 바꾸지 않는다.
 */
@Component
public class OutboxTracing {

  private static final String TRACE_PARENT = "traceparent";
  private static final String ORDER_ID = "order.id";

  private final Tracer tracer;
  private final Propagator propagator;

  public OutboxTracing(Tracer tracer, Propagator propagator) {
    this.tracer = tracer;
    this.propagator = propagator;
  }

  /**
   * 조리 완료는 타이머가 몇 분 뒤 일으키므로 주문 요청과 별도의 Trace로 시작하고, {@code order.id}로 함께 찾는다(ADR 0002).
   *
   * @return 새 Trace의 {@code traceparent}
   */
  public String startCompletionTrace(Long orderId) {
    Span span =
        tracer
            .spanBuilder()
            .setNoParent()
            .name("cooking.complete")
            .tag(ORDER_ID, String.valueOf(orderId))
            .start();
    try {
      return traceParentOf(span);
    } finally {
      span.end();
    }
  }

  /** 저장해 둔 {@code traceparent}를 부모로 삼아 발행한다. 값이 없으면(이전 버전이 저장한 행) 그대로 발행한다. */
  public void publishWithin(String traceParent, Runnable publish) {
    if (traceParent == null) {
      publish.run();
      return;
    }
    Span span =
        propagator
            .extract(Map.of(TRACE_PARENT, traceParent), Map::get)
            .name("outbox.publish")
            .start();
    try (Tracer.SpanInScope ignored = tracer.withSpan(span)) {
      publish.run();
    } catch (RuntimeException e) {
      span.error(e);
      throw e;
    } finally {
      span.end();
    }
  }

  private String traceParentOf(Span span) {
    Map<String, String> carrier = new HashMap<>();
    propagator.inject(span.context(), carrier, Map::put);
    return carrier.get(TRACE_PARENT);
  }
}
