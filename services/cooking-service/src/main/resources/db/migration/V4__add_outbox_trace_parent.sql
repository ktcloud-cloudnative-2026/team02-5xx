-- #617: 발행 때 추적을 잇기 위한 W3C traceparent. 이전 버전 Pod의 INSERT가 실패하지 않도록 NULL을 허용한다.
ALTER TABLE outbox_events ADD COLUMN trace_parent VARCHAR(55);
