import { createApp } from 'vue';
import EmftsRendererPlugin, { componentRegistry, Priority } from '@emfts/vue-registry';
import '@emfts/uimodel-composer/style.css';
import App from './App.vue';
import EnumSelect from './components/EnumSelect.vue';
import './style.css';

const app = createApp(App);
// Default editors per EDataType and the component registry the composer's widgets look up.
app.use(EmftsRendererPlugin);
// enums by the name of their literal (the default editor compares numbers and showed no value)
componentRegistry.registerForEnum(EnumSelect, undefined, { priority: Priority.OVERRIDE, displayName: 'EnumSelect' });
app.mount('#app');
