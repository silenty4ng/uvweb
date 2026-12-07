<template>
  <t-card :title="$t('stub.title')">
    <t-space direction="vertical">
      <p>{{ $t('stub.body') }}</p>
      <t-button theme="primary" @click="$router.push('/')">{{ $t('stub.back') }}</t-button>
    </t-space>
  </t-card>
</template>
