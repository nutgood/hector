{{- define "hector.fullname" -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "hector.commonLabels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "hector.labels" -}}
{{ include "hector.commonLabels" . }}
app.kubernetes.io/component: api
{{- end -}}

{{- define "hector.brokerLabels" -}}
{{ include "hector.commonLabels" . }}
app.kubernetes.io/component: broker
{{- end -}}

{{- define "hector.brokerSelectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: broker
{{- end -}}

{{- define "hector.egressLabels" -}}
{{ include "hector.commonLabels" . }}
app.kubernetes.io/component: egress
{{- end -}}

{{- define "hector.egressSelectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: egress
{{- end -}}

{{- define "hector.dbLabels" -}}
{{ include "hector.commonLabels" . }}
app.kubernetes.io/component: database
{{- end -}}

{{- define "hector.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: api
{{- end -}}

{{- define "hector.image" -}}
{{- if .Values.image.digest -}}
{{- printf "%s@%s" .Values.image.repository .Values.image.digest -}}
{{- else -}}
{{- printf "%s:%s" .Values.image.repository (default .Chart.AppVersion .Values.image.tag) -}}
{{- end -}}
{{- end -}}

{{- define "hector.sandboxImage" -}}
{{- $image := .Values.sandbox.image -}}
{{- if $image.digest -}}
{{- printf "%s@%s" $image.repository $image.digest -}}
{{- else -}}
{{- printf "%s:%s" $image.repository (default .Chart.AppVersion $image.tag) -}}
{{- end -}}
{{- end -}}

{{- define "hector.sandboxEnv" -}}
- name: HECTOR_SANDBOX_ENABLED
  value: {{ .Values.sandbox.enabled | quote }}
{{- if .Values.sandbox.enabled }}
- name: HECTOR_SANDBOX_NAMESPACE
  value: {{ .Values.sandbox.namespace | quote }}
- name: HECTOR_SANDBOX_IMAGE
  value: {{ include "hector.sandboxImage" . | quote }}
{{- with .Values.sandbox.storageClass }}
- name: HECTOR_SANDBOX_STORAGE_CLASS
  value: {{ . | quote }}
{{- end }}
{{- with .Values.sandbox.runtimeClassName }}
- name: HECTOR_SANDBOX_RUNTIME_CLASS
  value: {{ . | quote }}
{{- end }}
- name: HECTOR_SANDBOX_POOL_VOLUMES
  value: {{ .Values.sandbox.pool.volumes | quote }}
- name: HECTOR_SANDBOX_POOL_PODS
  value: {{ .Values.sandbox.pool.pods | quote }}
{{- with .Values.sandbox.browserTestOrigins }}
- name: HECTOR_SANDBOX_BROWSER_TEST_ORIGINS
  value: {{ join "," . | quote }}
{{- end }}
{{- end }}
{{- end -}}

{{- define "hector.publicHost" -}}
{{- regexReplaceAll `^[a-zA-Z][a-zA-Z0-9+.-]*://(\[[0-9a-fA-F:]+\]|[^:/]+)(:[0-9]+)?$` .Values.publicUrl "${1}" -}}
{{- end -}}

{{- define "hector.commonEnv" -}}
- name: HECTOR_ENV
  value: {{ .Values.env | quote }}
- name: HECTOR_PUBLIC_URL
  value: {{ required "publicUrl is required" .Values.publicUrl | quote }}
- name: HECTOR_LOG_LEVEL
  value: {{ .Values.logLevel | quote }}
{{- end -}}

{{- define "hector.migrateEnv" -}}
{{- include "hector.commonEnv" . }}
{{- if eq .Values.postgres.mode "cnpg" }}
- name: HECTOR_DB_OWNER_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "hector.fullname" . }}-db-owner
      key: password
# Kubernetes expands $(VAR) only into env entries defined after it
- name: HECTOR_DATABASE_URL_MIGRATE
  value: "postgres://hector_owner:$(HECTOR_DB_OWNER_PASSWORD)@{{ include "hector.fullname" . }}-db-rw:5432/hector?sslmode=require"
{{- else }}
{{- $secret := required "postgres.external.existingSecret is required when postgres.mode is external" .Values.postgres.external.existingSecret }}
- name: HECTOR_DATABASE_URL_MIGRATE
  valueFrom:
    secretKeyRef:
      name: {{ $secret | quote }}
      key: migrateUrl
{{- end }}
{{- end -}}

{{- define "hector.internalTokenEnv" -}}
- name: HECTOR_INTERNAL_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ include "hector.fullname" . }}-internal-token
      key: token
{{- end -}}

{{- define "hector.authDbEnv" -}}
{{- if eq .Values.postgres.mode "cnpg" }}
- name: HECTOR_DB_AUTH_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "hector.fullname" . }}-db-auth
      key: password
- name: HECTOR_DATABASE_URL_AUTH
  value: "postgres://hector_auth:$(HECTOR_DB_AUTH_PASSWORD)@{{ include "hector.fullname" . }}-db-rw:5432/hector?sslmode=require"
{{- else }}
- name: HECTOR_DATABASE_URL_AUTH
  valueFrom:
    secretKeyRef:
      name: {{ required "postgres.external.existingSecret is required when postgres.mode is external" .Values.postgres.external.existingSecret | quote }}
      key: authUrl
{{- end }}
{{- end -}}

{{- define "hector.brokerEnv" -}}
{{- include "hector.commonEnv" . }}
{{ include "hector.internalTokenEnv" . }}
{{- include "hector.authDbEnv" . }}
{{ include "hector.sandboxEnv" . }}
{{- end -}}

{{- define "hector.secretKeyEnv" -}}
- name: HECTOR_SECRET_KEY
  valueFrom:
    secretKeyRef:
      name: {{ .Values.secretKey.existingSecret | default (printf "%s-secret-key" (include "hector.fullname" .)) | quote }}
      key: key
{{- end -}}

{{- define "hector.providersEnv" -}}
{{- with .Values.providers.existingSecret }}
- name: HECTOR_PROVIDERS_FILE
  value: /etc/hector/providers/providers.json
{{- end }}
{{- end -}}

{{- define "hector.egressEnv" -}}
{{- include "hector.commonEnv" . }}
{{ include "hector.secretKeyEnv" . }}
{{- include "hector.authDbEnv" . }}
{{- with .Values.egress.testOriginMap }}
- name: HECTOR_EGRESS_TEST_ORIGIN_MAP
  value: {{ include "hector.egressTestOriginMap" $ | quote }}
{{- end }}
{{- end -}}

{{- define "hector.egressTestOriginMap" -}}
{{- $pairs := list }}
{{- range .Values.egress.testOriginMap }}
{{- $pairs = append $pairs (printf "%s=%s" (required "egress.testOriginMap[].from is required" .from) (required "egress.testOriginMap[].to is required" .to)) }}
{{- end }}
{{- join "," $pairs }}
{{- end -}}

{{- define "hector.pushSecretName" -}}
{{- $push := .Values.push }}
{{- if $push.existingSecret }}
{{- $push.existingSecret }}
{{- else if or $push.vapidPublicKey $push.vapidPrivateKey $push.expoAccessToken }}
{{- printf "%s-push" (include "hector.fullname" .) }}
{{- end }}
{{- end -}}

{{- define "hector.pushEnv" -}}
{{- $secret := include "hector.pushSecretName" . }}
{{- if $secret }}
{{- range $name, $key := dict "HECTOR_VAPID_PUBLIC_KEY" "vapidPublicKey" "HECTOR_VAPID_PRIVATE_KEY" "vapidPrivateKey" "HECTOR_EXPO_ACCESS_TOKEN" "expoAccessToken" }}
- name: {{ $name }}
  valueFrom:
    secretKeyRef:
      name: {{ $secret | quote }}
      key: {{ $key }}
      optional: true
{{- end }}
{{- end }}
{{- with .Values.push.vapidSubject }}
- name: HECTOR_VAPID_SUBJECT
  value: {{ . | quote }}
{{- end }}
{{- end -}}

{{- define "hector.apiEnv" -}}
{{- include "hector.commonEnv" . }}
{{ include "hector.internalTokenEnv" . }}
# fully qualified so sandbox pods in another namespace can use the same URL
- name: HECTOR_BROKER_URL
  value: "http://{{ include "hector.fullname" . }}-broker.{{ .Release.Namespace }}.svc:8081"
- name: HECTOR_EGRESS_URL
  value: "http://{{ include "hector.fullname" . }}-egress.{{ .Release.Namespace }}.svc:8090"
{{ include "hector.sandboxEnv" . }}
{{- include "hector.pushEnv" . }}
{{ include "hector.secretKeyEnv" . }}
{{- include "hector.providersEnv" . }}
- name: HECTOR_TRUSTED_PROXIES
  value: {{ join "," .Values.trustedProxies | quote }}
{{- if eq .Values.postgres.mode "cnpg" }}
- name: HECTOR_DB_APP_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "hector.fullname" . }}-db-app
      key: password
- name: HECTOR_DB_AUTH_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "hector.fullname" . }}-db-auth
      key: password
- name: HECTOR_DATABASE_URL_APP
  value: "postgres://hector_app:$(HECTOR_DB_APP_PASSWORD)@{{ include "hector.fullname" . }}-db-rw:5432/hector?sslmode=require"
- name: HECTOR_DATABASE_URL_AUTH
  value: "postgres://hector_auth:$(HECTOR_DB_AUTH_PASSWORD)@{{ include "hector.fullname" . }}-db-rw:5432/hector?sslmode=require"
{{- else }}
{{- $secret := required "postgres.external.existingSecret is required when postgres.mode is external" .Values.postgres.external.existingSecret }}
- name: HECTOR_DATABASE_URL_APP
  valueFrom:
    secretKeyRef:
      name: {{ $secret | quote }}
      key: appUrl
- name: HECTOR_DATABASE_URL_AUTH
  valueFrom:
    secretKeyRef:
      name: {{ $secret | quote }}
      key: authUrl
{{- end }}
{{- end -}}
