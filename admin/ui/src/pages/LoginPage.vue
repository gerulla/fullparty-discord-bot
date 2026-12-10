<script setup lang="ts">
import { ArrowRight, KeyRound, Layers3, Shield } from "@lucide/vue";
import { ref, watch } from "vue";
import { useDashboardContext } from "../composables/dashboardContext.js";

const { authStep, authBusy, authError, authNotice, authenticate, changeAuthStep } =
  useDashboardContext();
const username = ref("");
const password = ref("");
const code = ref("");
const enrollment = ref("");
watch(authStep, () => {
  password.value = "";
  code.value = "";
  enrollment.value = "";
});

async function submit(): Promise<void> {
  if (authStep.value === "mfa") {
    await authenticate({ code: code.value.trim() });
    code.value = "";
  } else if (authStep.value === "enrollment") {
    await authenticate({ enrollment: enrollment.value.trim(), password: password.value });
  } else {
    await authenticate({ username: username.value, password: password.value });
    password.value = "";
  }
}
</script>

<template>
  <main class="auth-shell">
    <header class="auth-top">
      <span class="brand-lockup"
        ><span class="brand-icon"><Layers3 :size="20" /></span
        ><strong>FullParty</strong></span
      >
    </header>
    <section class="auth-content" aria-labelledby="login-title">
      <div class="auth-icon">
        <Shield v-if="authStep === 'mfa'" :size="22" /><KeyRound v-else :size="22" />
      </div>
      <h1 id="login-title">
        {{
          authStep === "mfa"
            ? "Verify your sign-in"
            : authStep === "enrollment"
              ? "Activate staff account"
              : "Sign in to Bot Operations"
        }}
      </h1>
      <p v-if="authStep === 'mfa'" class="supporting-text">
        Enter the 8-digit code sent to your Discord DMs.
      </p>
      <form class="auth-form" @submit.prevent="submit">
        <label v-if="authStep === 'credentials'"
          >Username
          <input
            v-model="username"
            autocomplete="username"
            autocapitalize="off"
            spellcheck="false"
            maxlength="64"
            required
            :disabled="authBusy"
          />
        </label>
        <label v-else-if="authStep === 'enrollment'"
          >Enrollment code
          <input
            v-model="enrollment"
            type="password"
            maxlength="43"
            required
            autocomplete="off"
            :disabled="authBusy"
          />
        </label>
        <label v-if="authStep !== 'mfa'"
          >{{ authStep === "enrollment" ? "New password" : "Password" }}
          <input
            v-model="password"
            type="password"
            :autocomplete="
              authStep === 'enrollment' ? 'new-password' : 'current-password'
            "
            :minlength="authStep === 'enrollment' ? 14 : undefined"
            maxlength="256"
            required
            :disabled="authBusy"
          />
        </label>
        <label v-else
          >Discord verification code
          <input
            v-model="code"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            pattern="[0-9]{8}"
            maxlength="8"
            required
            :disabled="authBusy"
          />
        </label>
        <p v-if="authError" class="error-message" role="alert">{{ authError }}</p>
        <p v-if="authNotice" class="supporting-text" role="status">{{ authNotice }}</p>
        <button class="primary-button" type="submit" :disabled="authBusy">
          {{
            authBusy
              ? "Checking..."
              : authStep === "mfa"
                ? "Verify and sign in"
                : authStep === "enrollment"
                  ? "Activate account"
                  : "Sign in"
          }}
          <ArrowRight :size="17" aria-hidden="true" />
        </button>
      </form>
      <button
        class="text-button auth-alternate"
        type="button"
        :disabled="authBusy"
        @click="changeAuthStep(authStep === 'credentials' ? 'enrollment' : 'credentials')"
      >
        {{ authStep === "credentials" ? "Activate a staff account" : "Back to sign in" }}
      </button>
    </section>
  </main>
</template>
