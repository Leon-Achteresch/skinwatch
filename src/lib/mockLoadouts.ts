import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Loadout } from '@/bindings/Loadout'
import type { SkinVariant } from '@/bindings/SkinVariant'
import { place } from '@/features/loadout/model'
import { emptySlots, fitsSlot, weaponsFor } from '@/features/loadout/slots'
import type { Commands } from './api'
import { WEARS } from './skins'

type Family = { name: string; color: string; category: string; cents: (number | null)[]; icons: string[]; looks: (number | null)[] }

const FAMILIES: Family[] = [
  {
    name: 'AK-47 | Vulcan',
    color: '#eb4b4b',
    category: 'Gewehr',
    cents: [61000, 38500, 24800, 19700, 15900],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wiFO0POlPPNSMuWRDGKC_uJ_t-l9AXCxxEh14zjTztivci2ePQZ2W8NzTecD4BKwloLiYeqxtAOIj9gUyyngznQeF7I6QE8',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wiFO0POlPPNSMuWRDGKC_uNztOh8QmeylBh1426Gz437JyrEOA5zD5N0Q-MOsEG4moe2Yrjr5w2Pid8Rnir3kGoXuUSY1H7U',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wiFO0POlPPNSMuWRDGKC_uZzsfdwAS23wk1262zdwor9dn7DZgcjDcR1ELFc4RjuxNS1P-vlsQ3Xio1BzyrgznQeKVj_e7A',
    ],
  },
  {
    name: 'AK-47 | Neon Rider',
    color: '#eb4b4b',
    category: 'Gewehr',
    cents: [9800, 5400, 3650, 3400, 3300],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wiFO0POlV6poL_6sHG6UxPxJvOhuRz39xkQhsTnVzoygdy7Ea1UoCZQkRe9bs0brl9TvN-m0tVHYjY5CyS35jjQJsHhk4o5zcA',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wiFO0POlV6poL_6sHG6UxPxJveRtRjy-2x9_5GiBmYn4JHiVa1NyXMMkRuNe5ka5k9eyM-q2sQHc2NpCmyWvin5XrnE89iGyCXM',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wiFO0POlV6poL_6sHG6UxPxJuORoWTD9kxl04GjVwo2qcX7CZlIoWMAiQeYKsUSwlNblNu-04ALeg49EyHj3jTQJsHivAwB2zA',
    ],
  },
  {
    name: 'AK-47 | Slate',
    color: '#8847ff',
    category: 'Gewehr',
    cents: [1290, 620, 410, 400, 390],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wiVI0POlPPNSMOKcCGKD0ud5vuBlcCW6khUz_W3Sytb4cCqTOFUpWJtzTOUD5hPsw9a0Yrnrs1SK3ooXzy6shilM5311o7FVYrIufmI',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wiVI0POlPPNSMOKcCGKD0ud5vuBlcCS2kRQyvnOGw4r_d3OWZ1MnCpBwR-Rc5hbumtCzP-Kw7wSIiYsRnHr2i35MvS1s_a9cBkIkkRA2',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wiVI0POlPPNSMOKcCGKD0ud5vuBlcCG2lAs-_WvTn4uhdXqQPQcmDMZwFOADskXsk9G0NOy34w3WiolNmST42C1IvS51o7FVnP_ge3U',
    ],
  },
  {
    name: 'AK-47 | Safari Mesh',
    color: '#5e98d9',
    category: 'Gewehr',
    cents: [null, 310, 24, 38, 19],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wjFL0P-re6xSNPGdMWuZxuZi_rIxSirkkElyt2qEzI2heXiTaVIiX5siROQJtxnul4XnYbvgswOMgolbjXKpnRk9Yjk',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wjFL0P-re6xSNPGdMWqVxedjva86HSrnxkx3tTjdz42ud36fbwVxD8RyQbICtBe8kdXgZe624gCK2YhB02yg2fLyHdkl',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwlcK3wjFL0P-re6xSNPGdMW-VwPhv_rMwHyqxwUQl5T_Xn9asIn-RZwIiCsAhF7ZY40Swm4fmN-62sQCM2otbjXKp9tP05Sc',
    ],
  },
  {
    name: 'AWP | Neo-Noir',
    color: '#eb4b4b',
    category: 'Gewehr',
    cents: [9100, 4600, 3900, 3800, 3700],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwiYbf_jdk7uW-V6poL_6cB3WvzedxuPUnHirrxR4l423SyI39I3KXPwdxWZclQeNZ5EXskYfnNeyw71OMi9lNzDK-0H3r66pOTw',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwiYbf_jdk7uW-V6poL_6cB3WvzOtyufRkAS3rwE4h5D-Am939eXrGa1d1DJMlRe8Dshi-ltPvNbjr5AfWiIhHyX3gznQey5gGLwk',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLwiYbf_jdk7uW-V6poL_6cB3Wvyet3pvgnSn-wzUhx5jmGz976eC-XbAMpDcQiRuYKsBa6ldfuMuq351Hd2IMQyzK-0H2Gh4bBEw',
    ],
  },
  {
    name: 'M4A1-S | Decimator',
    color: '#d32ce6',
    category: 'Gewehr',
    cents: [4700, 2300, 1500, 1600, 1450],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8ypexwjFS4_ega6F_H_eAMWrEwL9JtORqRiSygRI1jDGMnYftb3iUb1dxW5ImFLNftxCxktflZLm2tgaP2otGyn_-hytOvy9q5elQV_A7uvqA6CRSoZY',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8ypexwjFS4_ega6F_H_eAMWrEwL9JtORqRiSygRI1jDCAnobsLGXBawMlXJohFLRY5BO5kILiMuzrsQTWi9gWnyr9insYuCZj5LtQVaEk5OSJ2CFIuQ75',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8ypexwjFS4_ega6F_H_eAMWrEwL9JtORqRiSygRI1jDWAm5ngbyjDaABxWJcmTbZe40Huk4e1MrzktQGMi90WnyqqjCMYvy9i4roABKQ7uvqAHBeqJFc',
    ],
  },
  {
    name: 'M4A4 | Neo-Noir',
    color: '#eb4b4b',
    category: 'Gewehr',
    cents: [7200, 4300, 2900, 2800, 2700],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8ypexwiFO0P_6afBSLvWcMWmfyPxJvOhuRz39wE1142vSztmvInvBOgV0W5R1FLYNuxW4wIbgNrmx4g2Kj4tMmCX93zQJsHgJr0dqFw',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8ypexwiFO0P_6afBSLvWcMWmfyPxJveRtRjy-2xh15D7dyN_9In7GaQN1C5V2QrReuhLtm9TlZb-w7gzbiY8Uyn_5jXlXrnE8Rz2LjAE',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8ypexwiFO0P_6afBSLvWcMWmfyPxJuORoWTD9xktz5DyEzdmhdSnCaA8gX5N3ReANtkTrktXmMezi4wTb34xAyCX8izQJsHj42P1awg',
    ],
  },
  {
    name: 'Desert Eagle | Printstream',
    color: '#eb4b4b',
    category: 'Pistole',
    cents: [8700, 5300, 4100, 3900, 3600],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL1m5fn8Sdk7OeRbKFsJ8-DHG6e1f1iouRoQha_nBovp3OGmdeqInyVP1V0XsYlRbEI50a5wNyzZr605AyI3t5MmCSohylAuC89_a9cBoMY9UkV',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL1m5fn8Sdk7OeRbKFsJ8-DHG6e1f1iouRoQha-kBkupjDLz9_6c3mWPFBxX8N0EOMIsULpmtHjPuvq41bc2dhAzy3_2ngfvHpt5_FCD_RJLjxjaQ',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL1m5fn8Sdk7OeRbKFsJ8-DHG6e1f1iouRoQha7kBwxqnPQnNmqcSrCPVVzDJB3ROVZ5xLpkIbvY-qws1CLgo5Dny783HtK6yts_a9cBrhYI1Ka',
    ],
  },
  {
    name: 'USP-S | Cortex',
    color: '#d32ce6',
    category: 'Pistole',
    cents: [1750, 890, 560, 540, 530],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLkjYbf7itX6vytbbZSI-WsG3SA_u1jpN5lRi67gVNz4G7Qm938cS_Da1AhXpB1EeVb4xm4mtDjN7vj4A3b2NpGyCr52i4Y8G81tMzdoYZ7',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLkjYbf7itX6vytbbZSI-WsG3SA_u1jpN5kSi26gBBp4D7TwoqsJC6faQUiWcchQrECu0Kwk4K2P-zltVHbj44RnyT2jH8b5zErvbgF1pSM3w',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLkjYbf7itX6vytbbZSI-WsG3SA_u1jpN5hSiiljFN-4juDn92gdSmRa1d1X5F2ReQPu0S_ldTiY7zrtlDaioIQnC-tj3hJ8G81tB_IqV3H',
    ],
  },
  {
    name: 'Glock-18 | Vogue',
    color: '#d32ce6',
    category: 'Pistole',
    cents: [1240, 680, 450, 430, 420],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL2kpnj9h1Y-s2pZKtuK8-WF2KTzuBiseJ9cCW6khUz_T-GyNavdCqRawN1CMFwTOcO5hO7loXiY-zmsQKPi44QzHj22ikcvy11o7FVfFOBmfY',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL2kpnj9h1Y-s2pZKtuK8-WF2KTzuBiseJ9cCS2kRQyvnOEwtb6dHyUOAEhWJdxTbELsxi4mtHuN-jr7wXfi44Xni2vjSsd7ydo_a9cBrvZd2pE',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL2kpnj9h1Y-s2pZKtuK8-WF2KTzuBiseJ9cCG2lAs-_W_TzN2pIn2UbQYiX8BzRuFcsUaxwNTjP-vltg2PjY9HniX73ytJvy91o7FVp8EYMmc',
    ],
  },
  {
    name: 'MAC-10 | Neon Rider',
    color: '#eb4b4b',
    category: 'Maschinenpistole',
    cents: [1390, 820, 590, 580, null],
    looks: [0, 0, 1, 1, null],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8n5WxrR1Y-s2jaac8cM-dC2ie0-dytfNWQyC0nQlp5DzTntmgdC7COABxX5NxQrUOtUS5w4LgMu6zsVCK2IJCmyisjitM6DErvbicsEA0SQ',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8n5WxrR1Y-s2jaac8cM-dC2ie0-dytfNWQiy3nAgq_W-An9yvIi2WbgZzA5RwF-QL5BDumoC0NL_kswCK2YIQmymt2y0Y5nl1o7FV43jaksE',
    ],
  },
  {
    name: 'MP9 | Starlight Protector',
    color: '#eb4b4b',
    category: 'Maschinenpistole',
    cents: [3200, 1700, 1100, 1050, 980],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8js_f-jFk4uL3V7d5IeKfB2CY1dF6ueZhW2flkUtztz_SzYypJSqRalUhDJNwQO4PsBXtx9HkN-K37w3bgohGmHn3kGoXuZ3lRdvF',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8js_f-jFk4uL3V7d5IeKfB2CY1dF7teVgWiT9wU0htTjWnI2qcHvEZgQlW5VyROAD50W6lYDnN-zi5QyM2YtGzir43zQJsHh8IziyOQ',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL8js_f-jFk4uL3V7d5IeKfB2CY1dF-teB_VmewkE5y5mSDntn8dy-RZgF1WZp0F-Fb5kXrxoW2MO_ltVeK2I9GxH32kGoXuZvQNNmc',
    ],
  },
  {
    name: 'Zeus x27 | Olympus',
    color: '#d32ce6',
    category: 'Ausrüstung',
    cents: [590, 260, 170, 160, 150],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLln4Xl7x1B6ue9V7BlNf6XC3WvxuFyj-1gSCGn2xl2sm7XnI6hdC-XPAcmXsF2RLIP4xbslty2NLvqswePjYlEySn33S9XrnE8cYTqlUY',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLln4Xl7x1B6ue9V7BlNf6XC3WvxuFyj-xsSyCmmFMk52SBw9qhJH6QOlAhWcEjQ-8I5BOwxNDlN-LntAyMg91DziWth3tI8G81tJsBsl6E',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyLln4Xl7x1B6ue9V7BlNf6XC3WvxuFyj-lsTj-q2xx-52WHwo6hd3KRaVUmDZd0EeAItROxkNLlZL-zslHZjd0Rm3_73CJXrnE8b_zFvJQ',
    ],
  },
  {
    name: '★ Driver Gloves | King Snake',
    color: '#eb4b4b',
    category: 'Handschuhe',
    cents: [null, 41000, 13900, 10800, 7600],
    looks: [0, 0, 1, 1, 2],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5T441rsfhr9kYDl7h1I4_utY5t-LvGYC3SbyOBJp-lgWyyMmRQguynLz4r6Iy7EbFchApNyR-dbtEbuw4XkN7jq7gHdjtoQzi37hiwYvytvt_FCD_Ql24JgJg',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5T441rsfhr9kYDl7h1I4_utY5t-LvGYC3SbyOBJp-lgWyyMmBgjuiiI1Nv_d33BaQUjA8MmF-QCskbswdTvY7_q7leNiN0Rnyz-3y4f6HxvsL4cEf1yOUfFUFk',
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5T441rsfhr9kYDl7h1I4_utY5t-LvGYC3SbyOBJp-lgWyyMnRgmpSTLztmpIHqTOwYiW5ElQe9Y5xjrk4DkNru34VPWi4xCzSWs33hA6S1v5PFCD_QaCOeyOA',
    ],
  },
  {
    name: '★ Butterfly Knife | Fade',
    color: '#eb4b4b',
    category: 'Messer',
    cents: [214000, 208000, null, null, null],
    looks: [0, 0, null, null, null],
    icons: [
      'i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIGz3UqlXOLrxM-vMGmW8VNxu5Dx60noTyL6kJ_m-B1Z-ua6bbZrLOmsD2avx-9ytd5lRi67gVNwsDvSwtqqc3iXZg4kCZYjReYLtRbum9XgYuvm5wbWjtgUzCn3iSsf8G81tFEeH9rw',
    ],
  },
]

const SINGLES: [string, string, string, number, string][] = [
  ['Sir Bloody Miami Darryl | The Professionals', '#eb4b4b', 'Agent', 7900, 'https://community.akamai.steamstatic.com/economy/image/i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIa-2lmxU-LR0dnuNm6E8Vl45Iv181z1fgn8oYby8iRe_OGnZ6psLM-FD3WWj-gn47Q-GH7qxkhwsWjWyN6pJynGZld0CJR3QOdbtRa4lIGxY7_g7wfAy9USZdxTISw'],
  ['The Elite Mr. Muhlik | Elite Crew', '#eb4b4b', 'Agent', 2100, 'https://community.akamai.steamstatic.com/economy/image/i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIa-2lmxU-LR0dnuNm6E8Vl45Iv181z1fgn8oZrl-DZk-fO8YaVjNPbdDTORmbsl5LQ-F3DlwE1y6jnWytqucnmfawMmWJEkFuQJskKwmoexM_SiuVLDZa0BGw'],
  ['Cmdr. Mae \'Dead Cold\' Jamison | SWAT', '#eb4b4b', 'Agent', 1500, 'https://community.akamai.steamstatic.com/economy/image/i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIa-2lmxU-LR0dnuNm6E8Vl45Iv181z1fh7lk6nz6iNP0OSveq1sLuSWQDGVlbx34-Q8HC3nk012tWzTzY79JHiQOgYpW8B3EeYN40HtxtzlNuz8p1uJLMIs6sE'],
  ['Music Kit | Daniel Sadowski, Crimson Assault', '#4b69ff', 'Musik-Kit', 410, 'https://community.akamai.steamstatic.com/economy/image/i0CoZ81Ui0m-9KwlBY1L_18myuGuq1wfhWSaZgMttyVfPaERSR0Wqmu7LAocGIijyEKzb_3d19nuMXqZ7FN554bw5U70ShTOzseu_HBZ6aurOvI5cPWSXGOSw-gjtLE4GHCxwktx6jjVw4msJHzGaQIgAowwG7B47VZqDQ'],
]

export const LOADOUT_ITEMS: { item: CatalogItem; cents: number }[] = [
  ...FAMILIES.flatMap(({ name, color, category, cents, icons, looks }) =>
    WEARS.flatMap((wear, index) => {
      const [price, look] = [cents[index], looks[index]]
      if (price == null || look == null) return []
      const imageUrl = `https://community.akamai.steamstatic.com/economy/image/${icons[look]}`
      return [{ item: { name: `${name} (${wear.name})`, rarityColor: color, category, imageUrl }, cents: price }]
    }),
  ),
  ...SINGLES.map(([name, rarityColor, category, cents, imageUrl]) => ({ item: { name, rarityColor, category, imageUrl }, cents })),
]

const START: [string, string][] = [
  ['AK-47', 'AK-47 | Redline (Field-Tested)'],
  ['AWP', 'AWP | Neo-Noir (Factory New)'],
  ['M4A1-S', 'M4A1-S | Printstream (Minimal Wear)'],
  ['Desert Eagle', 'Desert Eagle | Printstream (Factory New)'],
  ['USP-S', 'USP-S | Kill Confirmed (Field-Tested)'],
  ['MAC-10', 'MAC-10 | Neon Rider (Factory New)'],
]

const WEAPON_CATEGORIES = ['Gewehr', 'Pistole', 'Maschinenpistole', 'Schwere Waffe', 'Ausrüstung']

type LoadoutCommands = 'list_loadouts' | 'save_loadout' | 'remove_loadout' | 'loadout_options'
type Handlers = { [K in LoadoutCommands]: (args: Commands[K]['args']) => Commands[K]['result'] }

export function mockLoadouts(known: CatalogItem[], variantsOf: (name: string) => SkinVariant[], changed: () => void, empty: boolean): Handlers {
  const start = START.reduce(
    (slots, [weapon, skin]) => place(slots, slots.findIndex((slot) => slot.weapon === weapon), { weapon, skin }, true),
    emptySlots(),
  )
  let loadouts: Omit<Loadout, 'skins'>[] = empty ? [] : [{ id: 1, name: 'Schwarz-Weiß', budgetCents: null, slots: start }]
  let nextId = 2
  const priced = (loadout: Omit<Loadout, 'skins'>): Loadout => ({
    ...loadout,
    skins: [...new Set(loadout.slots.flatMap(({ skin }) => skin ?? []))].map((name) => {
      const variants = variantsOf(name)
      const own = variants.find(({ item }) => item.name === name)
      return { name, conditions: variants.filter(({ edition, phase }) => edition === own?.edition && phase === own.phase) }
    }),
  })
  return {
    list_loadouts: () => loadouts.map(priced),
    save_loadout: ({ loadout }) => {
      const saved = { ...loadout, id: loadout.id ?? nextId++ }
      loadouts = loadout.id === null ? [...loadouts, saved] : loadouts.map((old) => (old.id === saved.id ? saved : old))
      changed()
      return priced(saved)
    },
    remove_loadout: ({ id }) => {
      loadouts = loadouts.filter((loadout) => loadout.id !== id)
      changed()
      return null
    },
    loadout_options: ({ group, weapon }) => {
      const everyWeapon = weapon === null && weaponsFor(group, 't').length > 0
      const fitting = known.filter((item) =>
        everyWeapon ? WEAPON_CATEGORIES.includes(item.category ?? '') : (['t', 'ct'] as const).some((team) => fitsSlot({ team, group, weapon }, item)),
      )
      const families = new Map(fitting.map((item) => variantsOf(item.name)).map((variants) => [variants[0]!.item.name, variants]))
      return [...families.values()].map((all) => {
        const variants = all.filter(({ edition }) => edition === all[0]!.edition)
        const lows = variants.flatMap(({ buy }) => buy?.lowCents ?? [])
        return {
          item: variants[0]!.item,
          variants: variants.length,
          anyPhase: false,
          lowCents: lows.length ? Math.min(...lows) : null,
          highCents: lows.length ? Math.max(...lows) : null,
          collections: [],
        }
      })
    },
  }
}
