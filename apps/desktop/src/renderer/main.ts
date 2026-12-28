import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import { createApp } from 'vue';
import 'element-plus/dist/index.css';
import './design/tokens.css';
import './design/base.css';
import App from './App.vue';
import { boot } from './lib/state.ts';
import { serveAudio, serveMic } from './lib/sound.ts';

serveAudio();
void boot().then(serveMic);
createApp(App).use(ElementPlus, { locale: zhCn, emptyValues: [undefined, null] }).mount('#app');
