import chalk, { Chalk } from 'chalk';

const args = process.argv.slice(2);
const separator = args.indexOf('--');
const options = separator === -1 ? args : args.slice(0, separator);

/** Detects --no-color before Commander can print help or argument errors. */
const colors = new Chalk({ level: options.includes('--no-color') ? 0 : chalk.level });

export default colors;
