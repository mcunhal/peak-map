<template>
  <div class='stage stage-area'>
    <find-bounds></find-bounds>
    <h3>Area</h3>
    <div class='row'>
      <div class='col'>Elevation data<param-info k='demSource'></param-info></div>
      <div class='col c-2'>
        <select v-model='demSource'>
          <option v-for='s in demSources' :value='s.id' :key='s.id' :disabled='!s.available'>{{s.name}}</option>
        </select>
      </div>
    </div>

    <div class='row'>
      <div class='col'>Detail<param-info k='detail'></param-info></div>
      <div class='col c-2'>
        <input type='range' min='200' max='1600' step='50' v-model='detail'>
        <input type='number' step='50' v-model='detail' min='200' max='1600'>
      </div>
    </div>
  </div>
</template>

<script>
import FindBounds from '../FindBounds.vue';
import ParamInfo from '../ParamInfo.vue';
import panelMixin from './panelMixin';

/** Where on Earth, and from which elevation data at what detail. */
export default {
  name: 'AreaStage',
  mixins: [panelMixin],
  components: { FindBounds, ParamInfo },
};
</script>
