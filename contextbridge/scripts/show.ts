import { assembleContext } from '../src/core/assemble';
import { checkImplementation } from '../src/core/check';
import { renderCheck, renderContext } from '../src/core/render';
import { demoIssue, demoReferences, demoRelations, NAIVE_DIFF } from '../src/test/fixtures';
const pack = assembleContext(demoIssue('story'), demoRelations(), demoReferences);
console.log(renderContext(pack));
console.log('\n=====================================\n');
console.log(renderCheck(checkImplementation(pack, NAIVE_DIFF)));
