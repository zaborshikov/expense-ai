import test from 'node:test';
import assert from 'node:assert/strict';
import {csv,validRow,amountCents,validDate,normalize} from '../core.mjs';
const r={date:'2025-12-01',type:'Расход',category:'Продукты',account:'Основной',amount:'450.50'};
test('exact CSV format',()=>assert.equal(csv([r]),'Дата;Тип;Категория;Счёт;Сумма, ₽\n2025-12-01;Расход;Продукты;Основной;450.50\n'));
test('date validation',()=>{assert.equal(validDate('2024-02-29'),true);assert.equal(validDate('2025-02-29'),false);});
test('amount validation',()=>{assert.equal(amountCents('450,5'),45050);assert.equal(amountCents('-100'),null);assert.equal(amountCents('1.234'),null);});
test('category, CSV formula, row limit',()=>{assert.equal(validRow({...r,category:'Зарплата'}),false);assert.equal(validRow({...r,account:'=HYPERLINK()'}),false);assert.throws(()=>csv(Array(1001).fill(r)));});
test('normalization rejects unrelated categories',()=>assert.equal(normalize({...r,category:'Зарплата'}).category,'Без категории'));
