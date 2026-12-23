#!/usr/bin/env node
import { App } from 'aws-cdk-lib';

import { readConfig } from '../lib/config.js';
import { LogbookStack } from '../lib/logbook-stack.js';

const app = new App();
const config = readConfig(app.node);
const stackName = (app.node.tryGetContext('stackName') as string | undefined) ?? 'TheLogbook';

new LogbookStack(app, stackName, {
  config,
  // The account and region come from the credentials `cdk deploy` runs
  // with (AWS_PROFILE / AWS_REGION), not from anything committed here.
  env: { account: process.env['CDK_DEFAULT_ACCOUNT'], region: process.env['CDK_DEFAULT_REGION'] },
  description: 'The Logbook on ECS on EC2',
});
