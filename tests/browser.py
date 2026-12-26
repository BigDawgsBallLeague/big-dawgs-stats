"""Run against a local static server. All Supabase calls use fixtures."""
from playwright.sync_api import sync_playwright
import json,time,base64,os
url='http://127.0.0.1:'+str(int(os.getenv('BD_PORT','8137')))+'/'
def pid(i):return f'10000000-0000-0000-0000-{i:012d}'
players=[dict(id=pid(i),name=f'Example Player {i}',active=True,jersey_number=i) for i in range(1,11)]
games=[dict(id='game',completed=True,game_number=1,game_date='2027-01-03')]
stats=[dict(game_id='game',player_id=pid(i),team='Black' if i<=5 else 'White',one_pm=i,one_pa=i,two_pm=2,two_pa=3,rebounds=i,assists=1,steals=0,blocks=0,turnovers=0) for i in range(1,11)]
legacy=bool(os.getenv("BD_ORIGINAL_SCHEMA"))
sent=[]
removed=[]
admin=False
def mock(r):
    path=r.request.url.split('?')[0].split('/')[-1]
    if legacy:
        if path in ('bd_commissioner','bd_awards'):
            r.fulfill(status=404,json={'code':'PGRST202' if path=='bd_commissioner' else 'PGRST205','message':'missing'})
            return
        if path in ('games','player_stats') and r.request.method in ('POST','PATCH'):
            sent.append((path,r.request.post_data_json))
            if r.request.method=='PATCH':
                r.fulfill(json={'id':sent[0][1]['id']})
            else:r.fulfill(status=201)
            return
    if path=='logout':
        r.fulfill(json={})
        return
    if path=='token':
        encode=lambda d:base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip('=')
        token=encode(dict(alg='HS256'))+'.'+encode(dict(exp=int(time.time())+3600,sub='test'))+'.YWJj'
        r.fulfill(json=dict(access_token=token,refresh_token='fixture',expires_in=3600,token_type='bearer',user=dict(id='test')))
        return
    if path=='bd_publish':
        games[0]['id']=r.request.post_data_json['gid']
        for row in stats: row['game_id']=games[0]['id']
    if path=='bd_removed_games':
        r.fulfill(json=removed)
        return
    if path=='bd_remove_game':
        if r.request.post_data_json['removed']:
            removed.append(games.pop())
        else:
            games.append(removed.pop())
    if path.startswith('bd_') and path not in ['bd_commissioner','bd_awards']:
        sent.append((path,r.request.post_data_json))
        r.fulfill(status=204)
        return
    r.fulfill(json=dict(players=players,games=games,player_stats=stats,bd_awards=[],is_league_admin=admin,bd_commissioner=admin)[path])
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/chromium')
    t=b.new_page()
    t.set_default_timeout(6000)
    errors=[]
    t.on('pageerror',lambda e:errors.append(str(e)))
    t.on('requestfailed',lambda r:print(r.failure,r.url.split('?')[0]))
    t.route('**/*.supabase.co/**',mock)
    t.goto(url,wait_until='networkidle')
    print(t.inner_text('#status'),errors,flush=True)
    assert t.locator('.leader .person').count()>0
    for width,height in [(390,844),(768,1024),(1440,900)]:
        t.set_viewport_size(dict(width=width,height=height))
        for route in ['home','leaderboard','games','players','players/'+pid(1),'awards','admin']:
            t.goto(url+'#'+route)
            t.wait_for_timeout(90)
            assert t.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,route)
            if route=='home': t.screenshot(path=f'/tmp/home{width}.png')
    t.goto(url+'#players/'+pid(1))
    t.select_option('#trendKey','REB')
    assert t.text_content('.chart b')=='1'
    t.goto(url+'#leaderboard')
    t.click('[data-sort=REB]')
    assert 'Player 10' in t.inner_text('tbody td')
    t.select_option('#period','2027-02')
    assert 'No published' in t.inner_text('#page')
    t.goto(url+'#admin')
    def login():
        t.fill('#email','fixture@example.invalid')
        t.fill('#pw','fixture')
        t.click('#login button')
        t.wait_for_selector('#logout')
    login()
    assert not t.is_visible('#office')
    t.click('#logout')
    t.wait_for_selector('#login button')
    admin=True
    login()
    t.set_viewport_size(dict(width=820,height=1180))
    t.wait_for_selector('#start')
    for i in range(1,11):
        team='Black' if i<=5 else 'White'
        t.check(f'[data-team={team}][value="{pid(i)}"]')
    assert t.is_disabled(f'[data-team=White][value="{pid(1)}"]')
    t.fill('#date','2027-02-07')
    t.click('#start')
    assert t.inner_text('#clock')=='12:00'
    t.click('#clockstart')
    t.wait_for_function("document.querySelector('#clock').textContent==='11:59'")
    for i in range(9):t.click(f'[data-act="{i}"]')
    t.click('#undo')
    assert t.text_content('.Black h2')=='Black 3'
    t.reload(wait_until='networkidle')
    assert t.text_content('.Black h2')=='Black 3'
    t.evaluate('Date.now=()=>9999999999999')
    t.wait_for_function("document.querySelector('#clock').textContent==='00:00'")
    t.once('dialog',lambda d:d.dismiss())
    t.click('#discard')
    t.once('dialog',lambda d:d.accept())
    t.click('#finish')
    t.wait_for_selector('#start')
    if legacy:
        assert [call[0] for call in sent]==['games','player_stats','games']
        assert not sent[0][1]['completed'] and len(sent[1][1])==10
        assert sent[2][1]=={'completed':True}
        assert not errors,errors
        print('Original schema publishing passed')
        b.close()
        raise SystemExit(0)
    assert len(sent)==1 and sent[0][0]=='bd_publish'
    row=sent[0][1]['lines'][0]
    assert [row[k] for k in ['one_pm','one_pa','two_pm','two_pa','turnovers']]==[1,2,1,2,0]
    assert not errors,errors
    print('Browser checks passed')
    t.click('summary:text("Manage players")')
    form=t.locator(f'form[data-id="{pid(1)}"]')
    form.locator('[name=photo]').set_input_files('/tmp/home390.png')
    form.locator('button').click()
    t.wait_for_selector(f'form[data-id="{pid(1)}"] button',state='hidden')
    assert sent[-1][1]['picture'].startswith('data:image/jpeg;base64,')
    t.click('summary:text("Correct a published game")')
    t.select_option('#correct',sent[0][1]['gid'])
    t.fill('[name="0_rebounds"]','8')
    t.once('dialog',lambda d:d.accept())
    t.click('#editor button')
    t.wait_for_selector('#editor button',state='hidden')
    assert sent[-1][1]['lines'][0]['rebounds']==8
    t.click('summary:text("Review awards")')
    decision=t.locator('[data-title="Season MVP"]')
    decision.locator('select').select_option(pid(1))
    decision.locator('input').fill('Fixture decision')
    t.once('dialog',lambda d:d.accept())
    decision.locator('button').click()
    t.wait_for_selector('#review button',state='hidden')
    assert sent[-1][0]=='bd_approve'
    assert not errors,errors
    print('Management checks passed')
    t.click('summary:text("Correct a published game")')
    t.select_option('#correct',sent[0][1]['gid'])
    t.once('dialog',lambda d:d.dismiss())
    t.click('[data-remove]')
    assert not removed
    t.once('dialog',lambda d:d.accept())
    t.click('[data-remove]')
    t.wait_for_selector('[data-remove]',state='hidden')
    t.goto(url+'#leaderboard')
    t.wait_for_selector('#page .empty')
    t.goto(url+'#admin')
    t.click('summary:text("Deleted games")')
    t.click('#listDeleted')
    t.once('dialog',lambda d:d.accept())
    t.click('[data-restore]')
    t.wait_for_selector('[data-restore]',state='hidden')
    t.goto(url+'#leaderboard')
    t.wait_for_selector('.board')
    assert not errors and not removed
    print('Removal and restoration passed')
    if os.getenv('BD_CAPTURE'):
        with open(os.environ['BD_CAPTURE'],'x') as f:json.dump(sent,f)
