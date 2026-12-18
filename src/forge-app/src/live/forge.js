import { invoke, view, router } from '@forge/bridge';
import { mount } from './app.js';
import { CreateIssueModal } from '@forge/jira-bridge';
mount({invoke,context:()=>view.getContext(),openJira:path=>router.open(path),
  createIssue:(projectId,onClose)=>new CreateIssueModal({context:{projectId},onClose}).open()
});
