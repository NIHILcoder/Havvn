/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS local artifact generator. */
// Inline measured results in a single managed Codex canvas; no network access.
const fs=require('node:fs'),path=require('node:path');
const folder=path.resolve(process.argv[2]||'artifacts/performance-baseline/current');
if(!process.argv[3])throw Error('Pass the absolute managed canvas path');
const destination=path.resolve(process.argv[3]);
if(!destination.endsWith('.canvas.tsx'))throw Error('Expected .canvas.tsx');
const data=JSON.parse(fs.readFileSync(path.join(folder,'summary.json'),'utf8'));
if(data.runs<3||!data.budgets||data.rows.length!==5)throw Error('A completed repeated baseline is required');
const raw=JSON.parse(fs.readFileSync(path.join(folder,'run-1.json'),'utf8'));
if(raw.incomplete||raw.source.sha256!==data.source.sha256||raw.startedAt!==data.startedAt)throw Error('Summary and raw measurements belong to different runs');
const metadata={gpuCounterStatus:raw.gpuCounterStatus,gpuSamples:raw.rows.reduce((n,row)=>n+row.gpuEngines.length,0),gpuEngineRows:raw.rows.reduce((n,row)=>n+row.gpuEngines.reduce((sum,sample)=>sum+sample.engines.length,0),0)};
const source=`import {H1,H2,Text,Row,Grid,Stat,Callout,Select,BarChart,Table,Link,useState,useHostTheme} from 'cursor/canvas';
const data=${JSON.stringify(data)};
const metadata=${JSON.stringify(metadata)};
const names:Record<string,string>={'empty-start':'Пустой интерфейс','downloads-100':'100 загрузок','downloads-1000':'1000 загрузок','room-history':'История комнаты: 10 000 сообщений','heavy-remount':'Повторные открытия комнаты'};
const specs={startupMs:{label:'Готовность интерфейса после загрузки окна',unit:'мс'},interactionP95Ms:{label:'Команда → обновлённый DOM: p95',unit:'мс'},reactCommitP95Ms:{label:'React commit: p95',unit:'мс'},privateMiB:{label:'Private bytes всех процессов Electron',unit:'МиБ'},rendererHeapMiB:{label:'Использованный V8 heap интерфейса',unit:'МиБ'},cpuPercent:{label:'Сумма CPU процессов из Electron API',unit:'%'},syntheticBoundaryKiB:{label:'JSON на синтетической границе API',unit:'КиБ'},domNodes:{label:'Количество узлов DOM после сценария',unit:'узлы'}} as const;
type Metric=keyof typeof specs;
const fmt=(value:number)=>value.toLocaleString('ru-RU',{maximumFractionDigits:2});
const sourceCaption='Источник: artifacts/performance-baseline/current/run-1…3.json · '+new Date(data.startedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' — '+new Date(data.endedAt).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК';
export default function Baseline(){
  const theme=useHostTheme(),[metric,setMetric]=useState<Metric>('interactionP95Ms');
  const spec=specs[metric],rows=data.rows.filter(row=>row.metrics[metric].median!==null);
  const options=(Object.keys(specs) as Metric[]).filter(key=>data.rows.some(row=>row.metrics[key].median!==null)).map(value=>({value,label:specs[value].label}));
  return <div style={{maxWidth:1120,margin:'0 auto',padding:24,color:theme.text.primary,background:theme.bg.editor}}>
    <Text size="small" tone="secondary">HAVVN · OPT-02 · исходная серия</Text><H1>Где тратит ресурсы интерфейс</H1>
    <Text>Изолированный стенд с настоящими компонентами. Это отправная точка для последующих сравнений; ускорение по этой серии не заявляется.</Text>
    <Row gap={28} wrap><Stat value={data.runs} label="последовательных запуска"/><Stat value={data.rows.length} label="сценариев в каждом запуске"/><Stat value={data.conditions.cycles} label="циклов открытия и закрытия комнаты"/></Row>
    <Callout tone="neutral">Скрытое окно, production React с профилированием, синтетическая граница API. Все процессы здесь — процессы стенда Electron; сервер комнаты, torrent daemon, голос и игровая нагрузка в него не входят.</Callout>
    <Row justify="space-between" wrap><H2>{spec.label}</H2><Select value={metric} onChange={value=>setMetric(value as Metric)} options={options}/></Row>
    <Text size="small" tone="secondary">X: {spec.unit} · Y: сценарий · значения: медиана трёх запусков; для временных задержек — медиана трёх p95</Text>
    <BarChart horizontal categories={rows.map(row=>names[row.id])} series={[{name:'Медиана трёх запусков',data:rows.map(row=>Number((row.metrics[metric].median as number).toFixed(2))),tone:'info'}]} height={300} showValues valueSuffix={' '+spec.unit}/>
    <Text size="small" tone="secondary">{sourceCaption}. Задержка команды включает управление стендом и два оборота очереди событий; это оценка готовности DOM, без ожидания физического показа кадра.</Text>
    <Table headers={['Сценарий',spec.unit+': медиана',spec.unit+': мин…макс запусков','Предварительный порог, '+spec.unit]} rows={rows.map(row=>[names[row.id],fmt(row.metrics[metric].median as number),fmt(row.metrics[metric].min as number)+'…'+fmt(row.metrics[metric].max as number),Number.isFinite((data.budgets.rows as Record<string,Record<string,number>>)[row.id][metric])?fmt((data.budgets.rows as Record<string,Record<string,number>>)[row.id][metric]):'Нужны дополнительные измерения'])}/>
    <Grid columns="repeat(auto-fit,minmax(300px,1fr))" gap={28}>
      {data.rows.some(row=>row.cpuByRole.GPU)&&<section><H2>CPU GPU-процесса</H2><Text size="small" tone="secondary">Суммарная загрузка CPU процессов роли GPU, %: медиана средних по трём запускам.</Text>
        <Table headers={['Сценарий','CPU, %']} rows={data.rows.filter(row=>row.cpuByRole.GPU).map(row=>[names[row.id],fmt(row.cpuByRole.GPU.median as number)])}/>
        <Text size="small" tone="secondary">Аппаратные счётчики: {metadata.gpuCounterStatus}; временных выборок первого запуска: {metadata.gpuSamples}. Строк движков тестовых процессов: {metadata.gpuEngineRows}. {metadata.gpuEngineRows?'Сырые значения отдельных GPU engines хранятся в JSON отдельно от CPU.':'Аппаратная утилизация в этой серии не определена; отсутствие строки не считается нулём.'}</Text></section>}
      <section><H2>Условия</H2><Text>{data.conditions.cpu.trim()} · {data.conditions.logicalCpus} логических CPU · {fmt(data.conditions.ramBytes/1073741824)} ГиБ RAM</Text>
        <Text>{data.conditions.os.version} · {data.conditions.os.release} · Electron {data.conditions.electron}</Text>
        <Text>Питание: {data.conditions.onBattery?'батарея':'сеть'}. Прогрев: {data.conditions.warmupMs} мс. Окно: {data.conditions.viewport.join(' × ')} px. Эффекты: минимальные, уменьшение движения.</Text>
        <Text size="small" tone="secondary">HEAD {data.source.head.slice(0,12)} · исходники {data.source.sha256.slice(0,12)} · bundle {data.source.bundleSha256.slice(0,12)}. Изменённых и новых файлов в рабочем каталоге: {data.git.dirty.length}.</Text></section>
    </Grid>
    <H2>Как использовать пороги</H2><Text>Порог = максимум трёх запусков + наибольшее из 40% максимума, тройного разброса и запаса для данной метрики. Это предварительные границы этого компьютера и условий. CI проверяет структуру и освобождение подписок; численные пороги применяются отдельным сравнением при совпадающих условиях.</Text>
    <Text size="small" tone="secondary">Private bytes, working set и V8 heap измерены отдельно. GC не форсируется. Нулевые Paint/DrawFrame в скрытом окне не доказывают отсутствие перерисовки видимого окна или аппаратной нагрузки.</Text>
    <Text><Link href="D:/reps/Havvn/Havvn/docs/performance-baseline.md">Методика и реальные нагрузочные сценарии</Link> · <Link href="D:/reps/Havvn/Havvn/artifacts/performance-baseline/current/summary.json">Сводка и пороги</Link></Text>
  </div>;
}
`;
fs.writeFileSync(destination,source);console.log(destination);
