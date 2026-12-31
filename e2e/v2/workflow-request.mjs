import { isEphemeralCi, v2ApiUrl } from './environment.mjs';

// Real isolated browser builds opt into the scoped mutation facade. Hosted
// fixtures retain their legacy route until a separate coordinated rollout.
export function workflowEndpoint(workflow) {
  return new URL('/rest/v1/rpc/' + (isEphemeralCi(process.env) ? 'run_membership_inventory_workflow' : workflow), v2ApiUrl()).href;
}

export function matchesWorkflowRequest(request, workflow) {
  return request.method() === 'POST' && request.url() === workflowEndpoint(workflow) &&
    (!isEphemeralCi(process.env) || request.postDataJSON()?.p_workflow === workflow);
}
