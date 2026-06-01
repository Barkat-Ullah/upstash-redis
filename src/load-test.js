import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
    shared_iter_scenario: {
      executor: 'shared-iterations',
      vus: 100,           
      iterations: 10000,  
      maxDuration: '10m',
    },
  },
};

export default function () {

  const url = 'https://upstash-redis.vercel.app/api/v1/tasks'; 
  const params = {
    headers: {
      'Authorization':'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjZhMGRlMmJhMGRlNWIwZTM2YmMzYjc4NSIsIm5hbWUiOiJTdXBlciBBZG1pbiIsImVtYWlsIjoicHJvaGVybzU1MDBAZ21haWwuY29tIiwicm9sZSI6IlVTRVIiLCJpYXQiOjE3NzkzNTc0MTAsImV4cCI6MTc3OTk2MjIxMH0.9-QDHaMVKT8SvrGTE9bMGA2-g5VIPbnEU3eKMXnvw5Q', 
      'Content-Type': 'application/json',
    },
  };

  const res = http.get(url, params);
  
  check(res, {
    'status is 200': (r) => r.status === 200,
  });

  sleep(0.01); 
}