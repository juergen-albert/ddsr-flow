// The form page (second entry of the editor build: forms.html; docs/forms-bundle.md §5.2). The same
// renderer as the inspector (@emfts/uimodel-composer, @emfts/vue-registry), with our own field
// widget for all attributes (label, required mark, read-only, error of the server at the field).
import { createApp } from 'vue';
import EmftsRendererPlugin, { componentRegistry, Priority } from '@emfts/vue-registry';
import '@emfts/uimodel-composer/style.css';
import FormsApp from './FormsApp.vue';
import FormField from './FormField.vue';
import './forms.css';

const app = createApp(FormsApp);
app.use(EmftsRendererPlugin);
componentRegistry.register(FormField, {
  type: 'custom',
  matcher: (c) => (c.feature?.eClass().getName() === 'EAttribute' ? { matches: true, priority: Priority.OVERRIDE } : { matches: false, priority: 0 }),
}, { priority: Priority.OVERRIDE, displayName: 'FormField' } as never);
app.mount('#app');
