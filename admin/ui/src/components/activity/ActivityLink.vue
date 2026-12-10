<script setup lang="ts">
import type { ActivityKind } from "../../../../src/shared/contracts.js";
import { useDashboardContext } from "../../composables/dashboardContext.js";
import { activityHref, activityQuery, activitySection } from "../../lib/activity.js";

const props = defineProps<{
  kind: ActivityKind;
  recordId?: number;
  filters?: Record<string, string>;
}>();
const { navigate } = useDashboardContext();
const query = () => activityQuery(props.kind, props.filters);
function open(event: MouseEvent): void {
  if (
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    event.button !== 0
  )
    return;
  event.preventDefault();
  navigate(
    activitySection(props.kind),
    props.recordId ? String(props.recordId) : undefined,
    query(),
  );
}
</script>
<template>
  <a :href="activityHref(kind, recordId, query())" @click="open"><slot /></a>
</template>
