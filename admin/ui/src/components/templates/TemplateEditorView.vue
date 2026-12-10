<script setup lang="ts">
import { ArrowLeft, ChevronRight, History, Plus, Save, Send, Trash2 } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type {
  MessageTemplate,
  TemplateBlock,
  TemplateEditor,
  TemplateFixture,
  TemplatePreview,
} from "../../../../src/shared/contracts.js";
import { messageTemplateSchema } from "../../../../src/shared/schemas.js";
import { useDashboardContext } from "../../composables/dashboardContext.js";
import { formatDateTime, humanizeKey } from "../../lib/formatters.js";
import DiscordPreview from "./DiscordPreview.vue";
import { accent } from "./previewData.js";
import TemplateBlockEditor from "./TemplateBlockEditor.vue";
import TemplateEmbedRepeat from "./TemplateEmbedRepeat.vue";
import { blockKinds, move, newBlock } from "./templateBlocks.js";
import TemplateLinks from "./TemplateLinks.vue";
import TemplateRepeatedContent from "./TemplateRepeatedContent.vue";
import TemplateTestDialog from "./TemplateTestDialog.vue";
import TemplateTextLines from "./TemplateTextLines.vue";

const props = defineProps<{ targetKey: string; section: string }>();
const { api, navigate } = useDashboardContext();
const editor = ref<TemplateEditor | null>(null);
const draft = ref<MessageTemplate>({ version: 1, mode: "original", replacements: [] });
const fixture = ref<TemplateFixture>("example");
const stage = ref<"draft" | "published">("draft");
const kind = ref<TemplateBlock["type"]>("text");
const preview = ref<TemplatePreview | null>(null);
const previewLoading = ref(false);
const loading = ref(true);
const busy = ref(false);
const failure = ref("");
const notice = ref("");
const fieldsQuery = ref("");
const dialog = ref<HTMLDialogElement | null>(null);
const publicationReview = ref<{ before: TemplatePreview; after: TemplatePreview } | null>(
  null,
);
const reviewLoading = ref(false);
const reviewError = ref("");
const testDialog = ref<InstanceType<typeof TemplateTestDialog> | null>(null);
const confirmAction = ref<
  | { kind: "publish" }
  | { kind: "restore"; revision: number | null }
  | { kind: "leave" }
  | null
>(null);
const controller = new AbortController();
let reviewController: AbortController | undefined;
let focusField: HTMLInputElement | HTMLTextAreaElement | undefined;
const dirty = computed(
  () =>
    editor.value && JSON.stringify(draft.value) !== JSON.stringify(editor.value.draft),
);
const legacyModeAvailable = computed(
  () =>
    editor.value?.draft.mode === "original" ||
    editor.value?.published.mode === "original" ||
    draft.value.mode === "original",
);
const fieldRows = computed(() => {
  const search = fieldsQuery.value.trim().toLowerCase();
  return (
    editor.value?.target.fields.filter((field) =>
      [field.label, field.key, field.description].some((value) =>
        value.toLowerCase().includes(search),
      ),
    ) ?? []
  );
});
const modes = new Map<MessageTemplate["mode"], MessageTemplate>();

async function load(): Promise<void> {
  loading.value = true;
  failure.value = "";
  try {
    const { data } = await api.getTemplate(props.targetKey, controller.signal);
    setEditor(data);
  } catch (error) {
    if (!controller.signal.aborted)
      failure.value =
        error instanceof Error ? error.message : "Message output could not be loaded.";
  } finally {
    loading.value = false;
  }
}

function setEditor(value: TemplateEditor): void {
  editor.value = value;
  draft.value = messageTemplateSchema.parse(value.draft);
  modes.clear();
}

function switchMode(event: Event): void {
  if (!(event.target instanceof HTMLSelectElement)) return;
  const next = event.target.value;
  modes.set(draft.value.mode, messageTemplateSchema.parse(draft.value));
  if (next === "original")
    draft.value = modes.get(next) ?? { version: 1, mode: "original", replacements: [] };
  if (next === "components")
    draft.value = modes.get(next) ?? {
      version: 1,
      mode: "components",
      blocks: [{ type: "text", text: "" }],
    };
  if (next === "classic")
    draft.value = modes.get(next) ?? {
      version: 1,
      mode: "classic",
      content: "",
      links: [],
    };
}

function captureFocus(event: FocusEvent): void {
  const target = event.target;
  if (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLInputElement && target.type === "text")
  )
    focusField = target;
}

async function insert(key: string): Promise<void> {
  const token = `{{ ${key} }}`;
  if (
    focusField?.isConnected &&
    focusField.selectionStart !== null &&
    focusField.selectionEnd !== null
  ) {
    focusField.setRangeText(
      token,
      focusField.selectionStart,
      focusField.selectionEnd,
      "end",
    );
    focusField.dispatchEvent(new Event("input", { bubbles: true }));
    focusField.focus();
    return;
  }
  try {
    await navigator.clipboard.writeText(token);
    notice.value = "Variable copied.";
  } catch {
    notice.value = token;
  }
}

async function mutate(
  action: "draft" | "discard" | "publish" | "restore",
  revision?: number | null,
): Promise<void> {
  if (!editor.value || busy.value) return;
  busy.value = true;
  failure.value = "";
  notice.value = "";
  try {
    const { version } = editor.value;
    const { data } = await api.mutateTemplate(
      props.targetKey,
      action,
      {
        version,
        ...(action === "draft" ? { definition: draft.value } : {}),
        ...(revision === undefined ? {} : { revision }),
      },
      controller.signal,
    );
    if (controller.signal.aborted) return;
    setEditor(data);
    dialog.value?.close();
    notice.value =
      action === "draft"
        ? "Shared draft saved."
        : action === "publish"
          ? "Template published."
          : action === "restore"
            ? "Published presentation restored."
            : "Draft discarded.";
  } catch (error) {
    if (!controller.signal.aborted)
      failure.value =
        error instanceof Error ? error.message : "The template could not be updated.";
  } finally {
    busy.value = false;
  }
}

function confirm(action: NonNullable<typeof confirmAction.value>): void {
  confirmAction.value = action;
  dialog.value?.showModal();
  if (action.kind === "publish" && editor.value) {
    const target = editor.value;
    reviewController?.abort();
    const verification = new AbortController();
    reviewController = verification;
    reviewLoading.value = true;
    reviewError.value = "";
    publicationReview.value = null;
    const sample = fixture.value;
    void Promise.all([
      api.previewTemplate(props.targetKey, target.published, sample, verification.signal),
      api.previewTemplate(props.targetKey, target.draft, sample, verification.signal),
    ])
      .then(([before, after]) => {
        if (!verification.signal.aborted)
          publicationReview.value = { before: before.data, after: after.data };
      })
      .catch((error: unknown) => {
        if (!verification.signal.aborted)
          reviewError.value =
            error instanceof Error ? error.message : "The comparison is unavailable.";
      })
      .finally(() => {
        if (!verification.signal.aborted) reviewLoading.value = false;
      });
  }
}

function back(): void {
  if (dirty.value) confirm({ kind: "leave" });
  else navigate(props.section);
}

async function applyConfirmation(): Promise<void> {
  const action = confirmAction.value;
  if (action?.kind === "leave") {
    dialog.value?.close();
    navigate(props.section);
  } else if (action?.kind === "publish" && publicationReview.value?.after.message)
    await mutate("publish");
  else if (action?.kind === "restore") await mutate("restore", action.revision);
}

function setEmbedColor(event: Event): void {
  if (
    draft.value.mode === "classic" &&
    draft.value.embed &&
    event.target instanceof HTMLInputElement
  )
    draft.value.embed.color = Number.parseInt(event.target.value.slice(1), 16);
}

watch(
  () => [editor.value, fixture.value, stage.value, JSON.stringify(draft.value)] as const,
  ([value], _, onCleanup) => {
    if (!value) return;
    const previewController = new AbortController();
    previewLoading.value = true;
    const timer = setTimeout(() => {
      const current = stage.value === "published" ? value.published : draft.value;
      const checked = messageTemplateSchema.safeParse(current);
      if (!checked.success) {
        preview.value = {
          message: null,
          warnings: ["Complete the selected block's required fields."],
        };
        previewLoading.value = false;
        return;
      }
      void api
        .previewTemplate(
          props.targetKey,
          checked.data,
          fixture.value,
          previewController.signal,
        )
        .then(({ data }) => {
          if (!previewController.signal.aborted) preview.value = data;
        })
        .catch((error: unknown) => {
          if (!previewController.signal.aborted)
            preview.value = {
              message: null,
              warnings: [error instanceof Error ? error.message : "Preview unavailable."],
            };
        })
        .finally(() => {
          if (!previewController.signal.aborted) previewLoading.value = false;
        });
    }, 220);
    onCleanup(() => {
      clearTimeout(timer);
      previewController.abort();
    });
  },
  { immediate: true },
);
onMounted(() => {
  void load();
});
onBeforeUnmount(() => {
  controller.abort();
  reviewController?.abort();
});
</script>

<template>
  <div class="section-grid template-editor">
    <div v-if="loading" class="loading-line" role="status">Loading message output...</div>
    <div v-else-if="!editor" class="empty-state">
      <p v-if="failure" role="alert">{{ failure }}</p>
      <button class="text-button" type="button" @click="back">
        <ArrowLeft :size="16" /> Back to catalogue
      </button>
    </div>
    <template v-else>
      <header class="editor-header">
        <div>
          <button class="text-button back-link" type="button" @click="back">
            <ArrowLeft :size="15" />
            {{ section === "webhooks" ? "Webhook catalogue" : "Notification catalogue" }}
          </button>
          <h2>{{ editor.target.title }}</h2>
          <p>
            {{ editor.target.destination }} <span aria-hidden="true">·</span>
            <code>{{ editor.target.variant }}</code>
          </p>
        </div>
        <div class="button-row">
          <span class="status-chip" :class="{ degraded: dirty || editor.hasDraft }">{{
            dirty ? "Unsaved" : editor.hasDraft ? "Shared draft" : "Published"
          }}</span>
          <button
            class="inline-button"
            type="button"
            :disabled="busy || !dirty"
            @click="mutate('draft')"
          >
            <Save :size="16" /> Save draft
          </button>
          <button
            class="primary-button"
            type="button"
            :disabled="busy || !!dirty || !editor.hasDraft"
            @click="confirm({ kind: 'publish' })"
          >
            <Send :size="16" /> Publish
          </button>
        </div>
      </header>
      <p v-if="failure" class="error-message" role="alert">
        {{ failure }}
        <button class="text-button" type="button" :disabled="busy" @click="load">
          Reload
        </button>
      </p>
      <p v-if="notice" class="supporting-text" role="status">{{ notice }}</p>
      <div class="editor-columns">
        <aside class="panel field-picker">
          <div class="panel-heading"><h3>Payload fields</h3></div>
          <input
            v-model="fieldsQuery"
            type="search"
            aria-label="Filter payload fields"
            placeholder="Find a variable"
          />
          <div class="field-list">
            <div v-for="field in fieldRows" :key="field.key" class="field-entry">
              <button
                v-if="field.kind !== 'list'"
                class="field-token"
                type="button"
                @click="insert(field.key)"
                :title="field.description"
              >
                <span
                  ><strong>{{ field.label }}</strong
                  ><small class="mono">{{ field.key }}</small></span
                ><ChevronRight :size="14" />
              </button>
              <details v-else>
                <summary>{{ field.label }} <small>List</small></summary>
                <button
                  v-for="item in field.items"
                  :key="item.key"
                  class="field-token"
                  type="button"
                  @click="insert(`entry.${item.key}`)"
                >
                  <span
                    ><strong>{{ item.label }}</strong
                    ><small class="mono">entry.{{ item.key }}</small></span
                  ><ChevronRight :size="14" />
                </button>
              </details>
              <small v-if="field.kind !== 'list'" class="field-type"
                >{{ field.kind === "formatted" ? "Formatted text" : field.kind
                }}{{ field.optional ? " · optional" : "" }}</small
              >
              <span
                v-if="preview?.examples && !previewLoading"
                class="field-example"
                :class="{ 'field-example-missing': preview.examples[field.key] == null }"
                :title="preview.examples[field.key] ?? undefined"
                >{{ preview.examples[field.key] ?? "Not in this example" }}</span
              >
            </div>
            <p v-if="fieldRows.length === 0" class="empty-state">No matching fields.</p>
          </div>
        </aside>
        <section class="panel template-canvas" @focusin="captureFocus">
          <div class="panel-heading"><h3>Layout</h3></div>
          <label
            >Presentation<select :value="draft.mode" @change="switchMode">
              <option v-if="legacyModeAvailable" value="original">
                Original wording overrides
              </option>
              <option value="components">Discord Components V2</option>
              <option value="classic">Classic message or embed</option>
            </select></label
          >
          <div v-if="draft.mode === 'original'" class="template-form">
            <h3>Wording changes</h3>
            <div
              v-for="(change, index) in draft.replacements"
              :key="index"
              class="template-item"
            >
              <label>Matching text<input v-model="change.find" maxlength="400" /></label>
              <label
                >Replacement<textarea v-model="change.text" rows="2" maxlength="4000" />
              </label>
              <button
                class="tool-button"
                type="button"
                aria-label="Remove wording change"
                title="Remove wording change"
                @click="draft.mode === 'original' && draft.replacements.splice(index, 1)"
              >
                <Trash2 :size="16" />
              </button>
            </div>
            <button
              class="inline-button"
              type="button"
              :disabled="draft.replacements.length >= 20"
              @click="draft.replacements.push({ find: '', text: '' })"
            >
              <Plus :size="16" /> Add wording change
            </button>
          </div>
          <div v-else-if="draft.mode === 'components'" class="template-form">
            <TemplateBlockEditor
              v-for="(block, index) in draft.blocks"
              :key="index"
              :model-value="block"
              :fields="editor.target.fields"
              :first="index === 0"
              :last="index === draft.blocks.length - 1"
              @update:model-value="
                (value: TemplateBlock) => {
                  if (draft.mode === 'components') draft.blocks[index] = value;
                }
              "
              @up="draft.mode === 'components' && move(draft.blocks, index, -1)"
              @down="draft.mode === 'components' && move(draft.blocks, index, 1)"
              @remove="draft.mode === 'components' && draft.blocks.splice(index, 1)"
            />
            <div class="inline-form template-add-control">
              <label
                >Block type
                <select v-model="kind">
                  <option
                    v-for="option in blockKinds"
                    :key="option.value"
                    :value="option.value"
                  >
                    {{ option.label }}
                  </option>
                </select></label
              >
              <button
                class="inline-button"
                type="button"
                :disabled="draft.blocks.length >= 30"
                @click="draft.blocks.push(newBlock(kind))"
              >
                <Plus :size="16" /> Add block
              </button>
            </div>
            <label class="checkbox-field"
              ><input v-model="draft.fitText" type="checkbox" /> Fit long text to
              Discord's limit</label
            >
          </div>
          <div v-else class="template-form">
            <label
              >Message text<textarea v-model="draft.content" rows="3" maxlength="4000" />
            </label>
            <section class="template-block">
              <TemplateTextLines
                v-model="draft.lines"
                title="Opening lines"
                :fields="editor.target.fields"
              />
              <TemplateRepeatedContent
                v-model="draft.repeatedContent"
                :fields="editor.target.fields"
              />
              <TemplateTextLines
                v-model="draft.closingLines"
                title="Closing lines"
                :fields="editor.target.fields"
              />
              <label class="checkbox-field"
                ><input v-model="draft.fitContent" type="checkbox" /> Fit long text to
                Discord's limit</label
              >
            </section>
            <button
              v-if="!draft.embed"
              class="inline-button"
              type="button"
              @click="
                draft.embed = {
                  title: '',
                  description: '',
                  footer: '',
                  image: '',
                  thumbnail: '',
                  url: '',
                  fields: [],
                }
              "
            >
              <Plus :size="16" /> Add embed
            </button>
            <section v-else class="template-block">
              <header class="template-block-title">
                <strong>Embed</strong>
                <button
                  class="tool-button"
                  type="button"
                  title="Remove embed"
                  aria-label="Remove embed"
                  @click="delete draft.embed"
                >
                  <Trash2 :size="16" />
                </button>
              </header>
              <label>Title<input v-model="draft.embed.title" maxlength="256" /></label>
              <label
                >Description<textarea
                  v-model="draft.embed.description"
                  rows="3"
                  maxlength="4000"
                />
              </label>
              <label>Footer<input v-model="draft.embed.footer" maxlength="2048" /></label>
              <label
                >Embed link<input v-model="draft.embed.url" maxlength="2048"
              /></label>
              <label
                >Image URL<input v-model="draft.embed.image" maxlength="2048"
              /></label>
              <label
                >Thumbnail URL<input v-model="draft.embed.thumbnail" maxlength="2048"
              /></label>
              <label class="color-field"
                >Accent color
                <input
                  type="color"
                  :value="accent(draft.embed.color) ?? '#734dc7'"
                  @input="setEmbedColor"
              /></label>
              <label
                >Accent from payload<select v-model="draft.embed.colorFrom">
                  <option :value="undefined">Use selected color</option>
                  <option
                    v-for="field in editor.target.fields.filter(
                      (entry) => entry.kind === 'number',
                    )"
                    :key="field.key"
                    :value="field.key"
                  >
                    {{ field.label }}
                  </option>
                </select></label
              >
              <label
                >Timestamp<select v-model="draft.embed.timestamp">
                  <option :value="undefined">No timestamp</option>
                  <option
                    v-for="field in editor.target.fields.filter(
                      (entry) => entry.kind === 'timestamp',
                    )"
                    :key="field.key"
                    :value="field.key"
                  >
                    {{ field.label }}
                  </option>
                </select></label
              >
              <div
                v-for="(field, index) in draft.embed.fields"
                :key="index"
                class="template-item"
              >
                <label>Field label<input v-model="field.label" maxlength="256" /></label>
                <label
                  >Field value<textarea v-model="field.value" rows="2" maxlength="1024" />
                </label>
                <label class="checkbox-field"
                  ><input v-model="field.inline" type="checkbox" /> Inline</label
                >
                <label
                  >Display when<select v-model="field.when">
                    <option :value="undefined">Always</option>
                    <option
                      v-for="option in editor.target.fields"
                      :key="option.key"
                      :value="option.key"
                    >
                      {{ option.label }}
                    </option>
                  </select></label
                >
                <button
                  class="tool-button"
                  type="button"
                  title="Remove field"
                  aria-label="Remove field"
                  @click="
                    draft.mode === 'classic' && draft.embed?.fields.splice(index, 1)
                  "
                >
                  <Trash2 :size="16" />
                </button>
              </div>
              <button
                class="inline-button"
                type="button"
                :disabled="draft.embed.fields.length >= 25"
                @click="draft.embed.fields.push({ label: '', value: '', inline: false })"
              >
                <Plus :size="16" /> Add field
              </button>
              <TemplateEmbedRepeat
                v-model="draft.embed.repeatedFields"
                :fields="editor.target.fields"
              />
            </section>
            <h3>Links</h3>
            <TemplateLinks v-model="draft.links" :fields="editor.target.fields" />
          </div>
        </section>
        <aside class="panel preview-panel">
          <div class="panel-heading"><h3>Discord preview</h3></div>
          <div class="segmented-control" aria-label="Preview version">
            <button
              type="button"
              :aria-pressed="stage === 'draft'"
              @click="stage = 'draft'"
            >
              Draft
            </button>
            <button
              type="button"
              :aria-pressed="stage === 'published'"
              @click="stage = 'published'"
            >
              Published
            </button>
          </div>
          <label class="sample-picker"
            >Example data
            <select v-model="fixture">
              <option value="example">Typical payload</option>
              <option value="minimal">Missing optional fields</option>
              <option value="extended">Additional fields and outcomes</option>
              <option value="boundary">Limits and failure outcomes</option>
            </select></label
          >
          <p v-if="previewLoading && !preview" class="loading-line">
            Rendering preview...
          </p>
          <p
            v-for="warning in preview?.warnings"
            :key="warning"
            class="error-message"
            role="status"
          >
            {{ warning }}
          </p>
          <DiscordPreview
            v-if="preview?.message"
            :message="preview.message"
            :aria-busy="previewLoading"
          />
          <div class="studio-test-controls">
            <button
              type="button"
              class="inline-button"
              :disabled="
                !preview?.message ||
                previewLoading ||
                (stage === 'draft' && Boolean(dirty))
              "
              @click="testDialog?.open()"
            >
              <Send :size="15" /> Send test
            </button>
            <span v-if="stage === 'draft' && dirty" class="muted"
              >Save the draft to test these edits.</span
            >
          </div>
        </aside>
      </div>
      <section class="panel">
        <div class="panel-heading">
          <h3 class="heading-with-icon"><History :size="17" /> Revision history</h3>
          <div class="button-row">
            <button
              v-if="editor.hasDraft"
              class="text-button"
              type="button"
              :disabled="busy"
              @click="mutate('discard')"
            >
              Discard shared draft
            </button>
            <button
              v-if="editor.publishedRevision !== null"
              class="inline-button"
              type="button"
              :disabled="busy"
              @click="confirm({ kind: 'restore', revision: null })"
            >
              Restore built-in layout
            </button>
          </div>
        </div>
        <div v-if="editor.history.length" class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Revision</th>
                <th>Action</th>
                <th>Operator</th>
                <th>Time</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="revision in editor.history" :key="revision.id">
                <th scope="row">#{{ revision.id }}</th>
                <td>{{ humanizeKey(revision.action) }}</td>
                <td>{{ revision.author }}</td>
                <td>{{ formatDateTime(revision.createdAt) }}</td>
                <td>
                  <span
                    v-if="editor.publishedRevision === revision.id"
                    class="status-chip healthy"
                    >Live</span
                  >
                  <button
                    v-else
                    class="text-button"
                    type="button"
                    :disabled="busy"
                    @click="confirm({ kind: 'restore', revision: revision.id })"
                  >
                    Restore
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="empty-state">No published edits. The built-in layout is live.</p>
      </section>
      <TemplateTestDialog
        ref="testDialog"
        :target-key="targetKey"
        :version="editor.version"
        :fixture="fixture"
        :source="stage"
      />
      <dialog
        ref="dialog"
        class="confirm-dialog"
        :class="{ 'publication-dialog': confirmAction?.kind === 'publish' }"
        @close="reviewController?.abort()"
      >
        <h2>
          {{
            confirmAction?.kind === "publish"
              ? "Publish this template?"
              : confirmAction?.kind === "restore"
                ? "Restore this presentation?"
                : "Leave without saving?"
          }}
        </h2>
        <p class="supporting-text">
          {{
            confirmAction?.kind === "leave"
              ? "Your local changes to this shared draft will be lost."
              : `This changes future ${editor.target.title.toLowerCase()} messages globally. The bot keeps the same recipients and delivery rules.`
          }}
        </p>
        <template v-if="confirmAction?.kind === 'publish'">
          <p v-if="reviewLoading" class="loading-line" role="status">
            Comparing published message and draft...
          </p>
          <p v-if="reviewError" class="error-message" role="alert">{{ reviewError }}</p>
          <div v-if="publicationReview" class="publication-comparison">
            <section>
              <h3>Currently published</h3>
              <DiscordPreview
                v-if="publicationReview.before.message"
                :message="publicationReview.before.message"
              />
              <p v-else class="supporting-text">
                {{ publicationReview.before.warnings.join(" ") }}
              </p>
            </section>
            <section>
              <h3>After publishing</h3>
              <DiscordPreview
                v-if="publicationReview.after.message"
                :message="publicationReview.after.message"
              />
              <p v-else class="error-message" role="alert">
                {{ publicationReview.after.warnings.join(" ") }}
              </p>
            </section>
          </div>
        </template>
        <p v-if="failure" role="alert" class="error-message">{{ failure }}</p>
        <div class="button-row">
          <button
            class="inline-button"
            type="button"
            :disabled="busy"
            @click="dialog?.close()"
          >
            Cancel
          </button>
          <button
            class="primary-button"
            type="button"
            :disabled="
              busy ||
              (confirmAction?.kind === 'publish' && !publicationReview?.after.message)
            "
            @click="applyConfirmation"
          >
            {{ confirmAction?.kind === "publish" ? "Publish template" : "Confirm" }}
          </button>
        </div>
      </dialog>
    </template>
  </div>
</template>
