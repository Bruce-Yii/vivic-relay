import { invoke, view } from '@forge/bridge';
import { mount } from './app.js';
import { CreateIssueModal } from '@forge/jira-bridge';
mount({invoke,context:()=>view.getContext(),
  createIssue:(projectId,onClose)=>new CreateIssueModal({context:{projectId},onClose}).open()
});
