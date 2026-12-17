import { invoke, view } from '@forge/bridge';
import { mount } from './app.js';
mount({invoke,context:()=>view.getContext()});
