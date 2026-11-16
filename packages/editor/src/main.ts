import { createApp } from 'vue';
import EmftsRendererPlugin from '@emfts/vue-registry';
import '@emfts/uimodel-composer/style.css';
import App from './App.vue';
import './style.css';

const app = createApp(App);
// Default editors per EDataType and the component registry the composer's widgets look up.
app.use(EmftsRendererPlugin);
app.mount('#app');
